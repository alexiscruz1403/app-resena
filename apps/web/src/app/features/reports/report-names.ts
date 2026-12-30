import type { ReportReason } from '@vinlist/shared';

export const REASON_NAME: Record<ReportReason, string> = {
  impersonation: 'Suplantación de identidad',
  offensive_profile: 'Foto o descripción ofensiva',
  personal_data: 'Datos personales',
  harassment: 'Acoso',
  spam: 'Spam',
  disrespect: 'Falta de respeto',
  copied: 'Copia de letras o de reseñas ajenas',
  other: 'Otro',
};
