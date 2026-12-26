import type { NotePermissionRole } from '@/lib/electron-api';

export const READ_PERMISSION_LABELS: Record<NotePermissionRole, string> = { owner: 'Private', signed_in: 'Signed in', guest: 'Public' };
export const WRITE_PERMISSION_LABELS: Record<NotePermissionRole, string> = { owner: 'Owner', signed_in: 'Signed in', guest: 'Everyone' };
