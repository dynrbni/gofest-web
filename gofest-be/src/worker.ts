import http from 'node:http';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { processXenditPayouts } from './modules/finance/payout-transfer.service';
import { releaseDueProceeds } from './modules/finance/proceeds.service';
import { reconcileXenditPaymentMethods } from './modules/payments/xendit-methods.service';
import { releaseExpiredOrders } from './modules/orders/order.service';
import {
  processEmailQueue,
  verifySmtpConnection,
} from './modules/notifications/email.service';

let smtpStatus: { ready: boolean; errorCode?: string } = {
  ready: env.EMAIL_PROVIDER === 'console',
};

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    void prisma.$queryRaw`SELECT 1`.then(
      () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'ok',
            service: 'gofest-worker',
            emailProvider: env.EMAIL_PROVIDER,
            smtpReady: smtpStatus.ready,
            time: new Date().toISOString(),
          }),
        );
      },
      () => {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'unavailable', service: 'gofest-worker' }));
      },
    );
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'NOT_FOUND' }));
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(
      { port: env.WORKER_PORT, error },
      `Port worker ${env.WORKER_PORT} sudah digunakan oleh proses lain. Hentikan instance worker lama sebelum menjalankan ulang.`,
    );
  } else {
    logger.error({ error }, 'Gagal memulai HTTP server worker');
  }
  void shutdown('serverError', 1);
});

server.listen(env.WORKER_PORT, () => {
  logger.info(
    { port: env.WORKER_PORT, emailProvider: env.EMAIL_PROVIDER },
    'Gofest worker berjalan',
  );
  if (env.EMAIL_PROVIDER === 'smtp') {
    void verifySmtpConnection().then((result) => {
      if (result.ok) {
        smtpStatus = { ready: true };
        logger.info(
          {
            host: result.host,
            port: result.port,
            requireTLS: result.requireTLS,
            from: env.EMAIL_FROM,
          },
          'Koneksi SMTP Resend terverifikasi',
        );
      } else {
        smtpStatus = { ready: false, errorCode: result.errorCode };
        logger.warn(
          { errorCode: result.errorCode, message: result.message },
          'Koneksi SMTP belum siap saat worker dimulai',
        );
      }
    });
  }
});

let emailRunning = false;
let maintenanceRunning = false;

async function emailTick() {
  if (emailRunning) return;
  emailRunning = true;
  try {
    const emails = await processEmailQueue(20);
    if (emails > 0) {
      logger.info({ emails }, 'Worker memproses antrean email');
    }
  } catch (error) {
    logger.error(
      { err: error },
      'Worker gagal memproses antrean email; akan dicoba lagi pada siklus berikutnya.',
    );
  } finally {
    emailRunning = false;
  }
}

async function maintenanceTick() {
  if (maintenanceRunning) return;
  maintenanceRunning = true;
  try {
    const [expired, proceeds] = await Promise.all([
      releaseExpiredOrders(50),
      releaseDueProceeds(),
      processXenditPayouts(),
      reconcileXenditPaymentMethods(),
    ]);
    if (expired > 0 || proceeds > 0) {
      logger.info(
        { expiredOrders: expired, releasedProceeds: proceeds },
        'Worker menyelesaikan pemeliharaan berkala',
      );
    }
  } catch (error) {
    logger.error(
      { err: error },
      'Worker gagal memproses antrean berkala; periksa koneksi database. Akan dicoba lagi dalam 30 detik.',
    );
  } finally {
    maintenanceRunning = false;
  }
}

const emailTimer = setInterval(() => void emailTick(), 3_000);
emailTimer.unref();
const maintenanceTimer = setInterval(() => void maintenanceTick(), 30_000);
maintenanceTimer.unref();

void emailTick();
void maintenanceTick();

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Menutup worker');
  clearInterval(emailTimer);
  clearInterval(maintenanceTimer);
  if (!server.listening) {
    await prisma.$disconnect();
    process.exit(exitCode);
  }
  server.close(async (error) => {
    if (error) {
      logger.error({ error }, 'Gagal menutup HTTP server worker');
    }
    await prisma.$disconnect();
    process.exit(error ? 1 : exitCode);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT', 0));
process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled rejection');
});
