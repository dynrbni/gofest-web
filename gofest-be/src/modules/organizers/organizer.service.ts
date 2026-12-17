import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import type { publicOrganizerQuerySchema } from '@gofest/shared';
import type { Request } from 'express';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors';
import { writeAudit } from '../../lib/audit';
import { assertOwnedImage, normalizeImageKey } from '../uploads/upload.service';
import { notifyAdmins } from '../notifications/inbox.service';
import { deliverEmailNow, enqueueEmail } from '../notifications/email.service';
import {
  formatJakartaLongDate,
  resolveOrganizerReapplyBlockedUntil,
} from './organizer-ban';

const publicOrganizerSelect = {
  id: true,
  organizationName: true,
  slug: true,
  description: true,
  logoKey: true,
  bannerKey: true,
  contactEmail: true,
  contactPhone: true,
  location: true,
  websiteUrl: true,
  instagramUrl: true,
  tiktokUrl: true,
  status: true,
  createdAt: true,
} as const;

export async function applyAsOrganizer(
  userId: string,
  input: { organizationName: string; slug: string; description?: string },
  req: Request,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      organizerProfile: true,
    },
  });
  if (!user || user.status !== 'ACTIVE') {
    throw new ForbiddenError('Akun tidak aktif', 'ACCOUNT_INACTIVE');
  }
  if (user.role === 'ADMIN' || user.role === 'SUPERADMIN') {
    throw new ForbiddenError(
      'Akun admin tidak dapat mendaftar sebagai Event Organizer',
      'ADMIN_CANNOT_APPLY_ORGANIZER',
    );
  }

  const now = new Date();
  const existing = user.organizerProfile;
  if (existing) {
    if (existing.status === 'PENDING') {
      throw new ConflictError(
        'Pengajuan organizer kamu sedang menunggu review admin',
        'ORGANIZER_ALREADY_PENDING',
      );
    }
    if (existing.status === 'ACTIVE') {
      throw new ConflictError(
        'Akun ini sudah terdaftar sebagai Event Organizer (EO)',
        'ORGANIZER_ALREADY_ACTIVE',
      );
    }
    if (existing.status === 'SUSPENDED') {
      throw new ForbiddenError(
        'Profil organizer kamu sedang ditangguhkan. Hubungi admin untuk peninjauan.',
        'ORGANIZER_SUSPENDED',
      );
    }
    if (existing.status === 'REJECTED') {
      const blockedUntil = resolveOrganizerReapplyBlockedUntil(existing);
      if (blockedUntil && now < blockedUntil) {
        throw new ForbiddenError(
          `Pengajuan menjadi Event Organizer sebelumnya ditolak. Kamu sedang dalam masa ban 6 bulan dan baru dapat mengajukan kembali pada ${formatJakartaLongDate(blockedUntil)}.`,
          'ORGANIZER_REAPPLY_BANNED',
        );
      }
    }
  }

  const slugOwner = await prisma.organizerProfile.findUnique({ where: { slug: input.slug } });
  if (slugOwner && slugOwner.id !== existing?.id) {
    throw new ConflictError('Username organizer sudah dipakai', 'ORGANIZER_SLUG_TAKEN');
  }

  const { profile, queuedEmailId } = await prisma.$transaction(async (tx) => {
    const saved = existing
      ? await tx.organizerProfile.update({
          where: { id: existing.id },
          data: {
            organizationName: input.organizationName,
            slug: input.slug,
            description: input.description ?? null,
            status: 'PENDING',
            reviewNote: null,
            reviewedByUserId: null,
            reviewedAt: null,
            reapplyBlockedUntil: null,
          },
        })
      : await tx.organizerProfile.create({
          data: {
            userId,
            organizationName: input.organizationName,
            slug: input.slug,
            description: input.description ?? null,
          },
        });
    await writeAudit(
      {
        actorUserId: userId,
        action: 'ORGANIZER_APPLIED',
        resourceType: 'ORGANIZER',
        resourceId: saved.id,
        metadata: {
          organizationName: saved.organizationName,
          slug: saved.slug,
          reapplied: Boolean(existing),
        },
        req,
      },
      tx,
    );
    await notifyAdmins(tx, {
      title: 'Pengajuan partner EO baru',
      message: `${saved.organizationName} (${user.email})`,
      href: '/admin/organizers?status=PENDING',
      category: 'ORGANIZER',
    });
    const queuedEmail = await enqueueEmail(
      {
        to: user.email,
        subject: 'Pengajuan Partner Gofest Kamu Sudah Dikirim',
        template: 'ORGANIZER_APPLICATION_SUBMITTED',
        payload: {
          name: user.name,
          organizationName: saved.organizationName,
          slug: saved.slug,
          submittedAtFormatted: formatJakartaLongDate(now),
          statusUrl: `${env.WEB_URL}/organizer/apply`,
        },
      },
      tx,
    );
    return { profile: saved, queuedEmailId: queuedEmail.id };
  });

  const emailDelivery = await deliverEmailNow(queuedEmailId);
  return { organizer: profile, emailDelivery };
}

export async function getOwnOrganizer(userId: string) {
  const profile = await prisma.organizerProfile.findUnique({
    where: { userId },
    include: {
      _count: { select: { events: true } },
    },
  });
  if (!profile) {
    throw new NotFoundError('Kamu belum memiliki profil organizer', 'ORGANIZER_NOT_FOUND');
  }
  return {
    ...profile,
    reapplyBlockedUntil: resolveOrganizerReapplyBlockedUntil(profile),
  };
}

export async function updateOwnOrganizer(
  userId: string,
  input: {
    organizationName?: string;
    slug?: string;
    description?: string;
    logoKey?: string | null;
    bannerKey?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    location?: string | null;
    websiteUrl?: string | null;
    instagramUrl?: string | null;
    tiktokUrl?: string | null;
  },
  req: Request,
) {
  const profile = await prisma.organizerProfile.findUnique({ where: { userId } });
  if (!profile) {
    throw new NotFoundError('Kamu belum memiliki profil organizer', 'ORGANIZER_NOT_FOUND');
  }
  if (profile.status === 'SUSPENDED' || profile.status === 'REJECTED') {
    throw new ForbiddenError(
      'Profil organizer ini tidak dapat diubah. Hubungi admin untuk peninjauan.',
      'ORGANIZER_NOT_EDITABLE',
    );
  }
  if (input.slug && input.slug !== profile.slug) {
    const owner = await prisma.organizerProfile.findUnique({ where: { slug: input.slug } });
    if (owner) throw new ConflictError('Username organizer sudah dipakai', 'ORGANIZER_SLUG_TAKEN');
  }
  if (input.logoKey !== undefined && input.logoKey !== profile.logoKey)
    await assertOwnedImage(input.logoKey, userId, 'organizers');
  if (input.bannerKey !== undefined && input.bannerKey !== profile.bannerKey)
    await assertOwnedImage(input.bannerKey, userId, 'organizers');

  return prisma.$transaction(async (tx) => {
    const updated = await tx.organizerProfile.update({
      where: { id: profile.id },
      data: {
        ...(input.organizationName !== undefined
          ? { organizationName: input.organizationName }
          : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.logoKey !== undefined
          ? { logoKey: input.logoKey ? normalizeImageKey(input.logoKey) : null }
          : {}),
        ...(input.bannerKey !== undefined
          ? { bannerKey: input.bannerKey ? normalizeImageKey(input.bannerKey) : null }
          : {}),
        ...Object.fromEntries(
          (
            [
              'contactEmail',
              'contactPhone',
              'location',
              'websiteUrl',
              'instagramUrl',
              'tiktokUrl',
            ] as const
          )
            .filter((key) => input[key] !== undefined)
            .map((key) => [key, input[key] || null]),
        ),
      },
    });
    await writeAudit(
      {
        actorUserId: userId,
        action: 'ORGANIZER_PROFILE_UPDATED',
        resourceType: 'ORGANIZER',
        resourceId: profile.id,
        metadata: { fields: Object.keys(input) },
        req,
      },
      tx,
    );
    return updated;
  });
}

export async function getPublicOrganizer(
  slug: string,
  query: z.infer<typeof publicOrganizerQuerySchema>,
) {
  const publicStatuses = ['PUBLISHED', 'COMPLETED'] as const;
  const profile = await prisma.organizerProfile.findUnique({
    where: { slug },
    select: {
      ...publicOrganizerSelect,
      events: {
        where: { status: { in: [...publicStatuses] }, coverKey: { not: null } },
        orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
        take: 1,
        select: { coverKey: true },
      },
    },
  });
  if (!profile || profile.status !== 'ACTIVE')
    throw new NotFoundError('Organizer tidak ditemukan', 'ORGANIZER_NOT_FOUND');
  const now = new Date();
  const activeWhere: Prisma.EventWhereInput = {
    organizerId: profile.id,
    status: 'PUBLISHED',
    endsAt: { gt: now },
  };
  const pastWhere: Prisma.EventWhereInput = {
    organizerId: profile.id,
    OR: [{ status: 'COMPLETED' }, { status: 'PUBLISHED', endsAt: { lte: now } }],
  };
  const [active, past] = await prisma.$transaction([
    prisma.event.count({ where: activeWhere }),
    prisma.event.count({ where: pastWhere }),
  ]);
  const total = query.period === 'past' ? past : active;
  const totalPages = Math.max(1, Math.ceil(total / query.limit));
  const page = Math.min(query.page, totalPages);
  const events = await prisma.event.findMany({
    where: query.period === 'past' ? pastWhere : activeWhere,
    orderBy: [{ startsAt: query.period === 'past' ? 'desc' : 'asc' }, { id: 'asc' }],
    skip: (page - 1) * query.limit,
    take: query.limit,
    select: {
      id: true,
      title: true,
      slug: true,
      summary: true,
      coverKey: true,
      type: true,
      venueName: true,
      city: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      status: true,
      isDemo: true,
      category: { select: { id: true, name: true, slug: true } },
      ticketTypes: {
        where: { isActive: true },
        select: { price: true, quotaTotal: true, quantitySold: true, quantityReserved: true },
      },
    },
  });
  const { events: bannerEvents, ...organizer } = profile;
  return {
    ...organizer,
    fallbackBannerKey: bannerEvents[0]?.coverKey ?? null,
    eventCounts: { active, past, total: active + past },
    eventsPagination: {
      page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
    events: events.map(({ ticketTypes, ...event }) => ({
      ...event,
      priceFrom: ticketTypes.length ? Math.min(...ticketTypes.map((ticket) => ticket.price)) : null,
      isSoldOut:
        ticketTypes.length === 0 ||
        ticketTypes.every(
          (ticket) => ticket.quantitySold + ticket.quantityReserved >= ticket.quotaTotal,
        ),
    })),
  };
}
