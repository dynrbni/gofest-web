import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import { prisma } from '../../src/lib/prisma';
import { verifiedRegistration } from '../helpers';

const app = createApp();

const buyer = {
  name: 'Budi Pembeli',
  username: 'budipembeli',
  email: 'budi@example.com',
  phone: '081234567890',
  password: 'Rahasia123!',
};

describe('auth', () => {
  let registration: Awaited<ReturnType<typeof verifiedRegistration>>;
  beforeEach(async () => {
    registration = await verifiedRegistration(app, buyer);
  });
  it('registers a user and returns an active session', async () => {
    const agent = request.agent(app);
    const response = await agent.post('/api/v1/auth/register').send(registration);

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data.user.email).toBe(buyer.email);
    expect(response.body.data.user.roles).toContain('USER');

    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.name).toBe(buyer.name);
  });

  it('rejects duplicate email addresses', async () => {
    await request(app).post('/api/v1/auth/register').send(registration);
    const response = await request(app).post('/api/v1/auth/register').send(registration);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('rejects an invalid password', async () => {
    await request(app).post('/api/v1/auth/register').send(registration);
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: buyer.email, password: 'Salah123' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rotates refresh sessions and rejects reuse of the old token', async () => {
    const registerResponse = await request(app).post('/api/v1/auth/register').send(registration);
    const oldCookies = registerResponse.headers['set-cookie'] as unknown as string[];
    const oldRefresh = oldCookies.find((cookie) => cookie.startsWith('gf_refresh='));

    expect(oldRefresh).toBeTruthy();

    const firstRefresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefresh!);
    expect(firstRefresh.status).toBe(200);

    const reused = await request(app).post('/api/v1/auth/refresh').set('Cookie', oldRefresh!);
    expect(reused.status).toBe(401);
    expect(reused.body.error.code).toBe('SESSION_REUSED');
  });

  it('rotates and revokes a native session without using cookies', async () => {
    const register = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Gofest-Client', 'native')
      .send(registration);
    expect(register.status).toBe(201);
    expect(register.headers['set-cookie']).toBeUndefined();
    expect(register.headers['cache-control']).toBe('no-store');
    const firstRefreshToken = register.body.data.refreshToken;
    expect(firstRefreshToken).toEqual(expect.any(String));

    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Gofest-Client', 'native')
      .send({ refreshToken: firstRefreshToken });
    expect(refresh.status).toBe(200);
    expect(refresh.body.data.refreshToken).not.toBe(firstRefreshToken);
    const authorization = `Bearer ${refresh.body.data.accessToken}`;
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', authorization)).status,
    ).toBe(200);

    const logout = await request(app)
      .post('/api/v1/auth/logout')
      .set('X-Gofest-Client', 'native')
      .send({ refreshToken: refresh.body.data.refreshToken });
    expect(logout.status).toBe(200);
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', authorization)).status,
    ).toBe(401);
  });

  it('records mobile app device info on native sessions', async () => {
    const register = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Gofest-Client', 'native')
      .set('User-Agent', 'GoFestMobile/1.0 (iOS; Mobile)')
      .send(registration);
    expect(register.status).toBe(201);

    const sessions = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${register.body.data.accessToken}`);
    expect(sessions.status).toBe(200);
    expect(sessions.body.data.sessions[0].deviceInfo).toBe('GoFest App on iOS (Mobile)');
  });

  it('keeps the refresh token in an HttpOnly cookie for browser requests', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', env.WEB_URL)
      .set('X-Gofest-Client', 'native')
      .send(registration);
    expect(response.status).toBe(201);
    expect(response.body.data.refreshToken).toBeUndefined();
    expect(response.headers['set-cookie']).toEqual(
      expect.arrayContaining([expect.stringMatching(/^gf_refresh=.*HttpOnly/i)]),
    );
  });

  it('revokes the refresh session on logout', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/register').send(registration);

    const logout = await agent.post('/api/v1/auth/logout').send({});
    expect(logout.status).toBe(200);

    const refresh = await agent.post('/api/v1/auth/refresh').send({});
    expect(refresh.status).toBe(401);
  });

  it('resets a password through the email outbox token', async () => {
    await request(app).post('/api/v1/auth/register').send(registration);
    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: buyer.email });
    expect(forgot.status).toBe(200);

    const email = await prisma.emailNotification.findFirst({
      where: { template: 'PASSWORD_RESET' },
      orderBy: { createdAt: 'desc' },
    });
    expect(email).toBeTruthy();
    const payload = email!.payload as { resetUrl: string };
    const token = new URL(payload.resetUrl).searchParams.get('token');
    expect(token).toBeTruthy();

    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'PasswordBaru123!' });
    expect(reset.status).toBe(200);

    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: buyer.email, password: buyer.password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: buyer.email, password: 'PasswordBaru123!' });
    expect(newLogin.status).toBe(200);
  });

  it('updates the profile of the current user including username and international phone', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/register').send(registration);
    const response = await agent.patch('/api/v1/auth/profile').send({
      name: 'Budi Baru',
      username: 'budi_baru_99',
      phone: '+12025550123',
    });
    expect(response.status).toBe(200);
    expect(response.body.data.user.name).toBe('Budi Baru');
    expect(response.body.data.user.username).toBe('budi_baru_99');
    expect(response.body.data.user.phone).toBe('+12025550123');

    // Second user cannot claim the same username
    const secondReg = await verifiedRegistration(app, {
      ...buyer,
      email: 'siti@example.com',
      username: 'sitipembeli',
    });
    const agentB = request.agent(app);
    await agentB.post('/api/v1/auth/register').send(secondReg);
    const conflict = await agentB.patch('/api/v1/auth/profile').send({
      name: 'Siti',
      username: 'budi_baru_99',
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('changes password for authenticated user, revokes other sessions, and keeps current session active', async () => {
    const deviceA = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Gofest-Client', 'native')
      .send(registration);
    expect(deviceA.status).toBe(201);

    const deviceB = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Gofest-Client', 'native')
      .send({ email: buyer.email, password: buyer.password });
    expect(deviceB.status).toBe(200);

    const wrongCurrent = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${deviceA.body.data.accessToken}`)
      .send({ currentPassword: 'SalahPassword1!', newPassword: 'PasswordBaru123!' });
    expect(wrongCurrent.status).toBe(400);
    expect(wrongCurrent.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${deviceA.body.data.accessToken}`)
      .send({ currentPassword: buyer.password, newPassword: 'PasswordBaru123!' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.changed).toBe(true);
    expect(changed.body.data.revokedOtherSessions).toBe(1);

    // Current session stays valid
    const meA = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${deviceA.body.data.accessToken}`);
    expect(meA.status).toBe(200);

    // Other device session was revoked
    const meB = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${deviceB.body.data.accessToken}`);
    expect(meB.status).toBe(401);

    // Old password rejected, new password accepted
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: buyer.email, password: buyer.password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: buyer.email, password: 'PasswordBaru123!' });
    expect(newLogin.status).toBe(200);
  });
});
