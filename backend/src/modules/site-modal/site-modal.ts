import { Router, Request, Response, NextFunction } from 'express';
import { Role } from '@prisma/client';
import { z } from 'zod';
import prisma from '../../prisma';
import { authenticate, authorize } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { uploadImage } from '../../middleware/upload';
import { AppError } from '../../middleware/error';
import { HttpStatus } from '../../constants/httpStatus';
import { success } from '../../utils/response';
import { uploadImage as uploadToCloudinary } from '../../utils/cloudinary';

/**
 * Admin-managed "Modal Message": one title + Markdown body popup shown on the
 * public web landing page while `enabled` is on.
 *
 * Stored as a single JSON row in platform_settings under SITE_MODAL_KEY. That
 * key is hidden from the generic /admin/settings read/write (see
 * AdminRepository) so the big Settings page can't round-trip a stale copy over
 * edits made here.
 */
export const SITE_MODAL_KEY = 'siteModal.config';

export interface SiteModalConfig {
  enabled: boolean;
  title: string;
  body: string;
  /** ISO time of the last save; the web uses it as the "seen" version, so an
   *  edited message shows again to visitors who closed the previous one. */
  updatedAt: string | null;
}

const EMPTY: SiteModalConfig = { enabled: false, title: '', body: '', updatedAt: null };

export async function getSiteModal(): Promise<SiteModalConfig> {
  const row = await prisma.platformSetting.findUnique({ where: { key: SITE_MODAL_KEY } });
  if (!row) return EMPTY;
  try {
    const parsed = JSON.parse(row.value) as Partial<SiteModalConfig>;
    return {
      enabled: parsed.enabled === true,
      title: typeof parsed.title === 'string' ? parsed.title : '',
      body: typeof parsed.body === 'string' ? parsed.body : '',
      updatedAt: parsed.updatedAt ?? row.updatedAt.toISOString(),
    };
  } catch {
    return EMPTY;
  }
}

const saveSchema = z
  .object({
    enabled: z.boolean(),
    title: z.string().trim().max(150, 'Title must be 150 characters or fewer'),
    body: z.string().max(20000, 'Body is too long'),
  })
  .refine((v) => !v.enabled || v.title.length > 0, { message: 'Title is required to turn the modal on', path: ['title'] })
  .refine((v) => !v.enabled || v.body.trim().length > 0, { message: 'Body is required to turn the modal on', path: ['body'] });

// Wide images keep their ratio; bounded so a phone photo doesn't ship at 4000px.
const BODY_IMAGE_TRANSFORMATION = [{ width: 1200, height: 1200, crop: 'limit' }];

// ── Admin ─────────────────────────────────────────────────────────────────────
export const siteModalAdminRoutes = Router();
siteModalAdminRoutes.use(authenticate, authorize(Role.ADMIN));

siteModalAdminRoutes.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    success(res, await getSiteModal(), 'Modal message retrieved');
  } catch (err) {
    next(err);
  }
});

siteModalAdminRoutes.put('/', validate(saveSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { enabled, title, body } = req.body as z.infer<typeof saveSchema>;
    const config: SiteModalConfig = { enabled, title, body, updatedAt: new Date().toISOString() };
    const value = JSON.stringify(config);
    await prisma.platformSetting.upsert({
      where: { key: SITE_MODAL_KEY },
      update: { value },
      create: { key: SITE_MODAL_KEY, value },
    });
    success(res, config, 'Modal message saved');
  } catch (err) {
    next(err);
  }
});

siteModalAdminRoutes.post('/image', uploadImage.single('image'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file) throw new AppError('No image file provided', HttpStatus.BAD_REQUEST);
    const url = await uploadToCloudinary(req.file.buffer, 'site-modal/images', `modal_${Date.now()}`, BODY_IMAGE_TRANSFORMATION);
    success(res, { url }, 'Image uploaded');
  } catch (err) {
    next(err);
  }
});

// ── Public ────────────────────────────────────────────────────────────────────
export const siteModalPublicRoutes = Router();

// Returns `null` while the toggle is off so the landing page has nothing to show.
siteModalPublicRoutes.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const config = await getSiteModal();
    res.setHeader('Cache-Control', 'no-store');
    success(res, config.enabled ? { title: config.title, body: config.body, version: config.updatedAt } : null, 'Modal message retrieved');
  } catch (err) {
    next(err);
  }
});
