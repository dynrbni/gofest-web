import { createApp } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';

const app = createApp();

void prisma.$connect().then(
  () => logger.info('Koneksi database siap'),
  (err: unknown) =>
    logger.error(
      { err },
      'Database belum tersedia. Periksa PostgreSQL dan DATABASE_URL; API akan pulih saat koneksi kembali.',
    ),
);

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Gofest API berjalan');
});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(
      { port: env.PORT, error },
      `Port ${env.PORT} sudah digunakan oleh proses API lain. Hentikan instance lama sebelum menjalankan ulang.`,
    );
  } else {
    logger.error({ error }, 'Gagal memulai HTTP server API');
  }
  void shutdown('serverError', 1);
});

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Menutup API');

  const forceTimer = setTimeout(() => {
    logger.error('Penutupan API melewati batas waktu');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  if (!server.listening) {
    await prisma.$disconnect();
    clearTimeout(forceTimer);
    process.exit(exitCode);
  }

  server.close(async (error) => {
    if (error) {
      logger.error({ error }, 'Gagal menutup HTTP server');
    }
    await prisma.$disconnect();
    clearTimeout(forceTimer);
    process.exit(error ? 1 : exitCode);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT', 0));
process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled rejection');
});
process.on('uncaughtException', (error) => {
  logger.error({ error }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});
