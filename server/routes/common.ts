import { z } from 'zod';

export class ApiError extends Error {
  constructor(public statusCode: number, public error: string, message: string) { super(message); }
}

export const optionalText = (limit: number) => z.preprocess(
  (value) => typeof value === 'string' ? value.trim() || null : value,
  z.union([z.string().max(limit), z.null()]).optional(),
);
const requiredText = (limit: number) => z.string().trim().min(1).max(limit);
const sexInput = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toUpperCase();
  return normalized === 'M' || normalized === 'F' ? normalized : 'U';
}, z.enum(['M', 'F', 'U']));

export const personInputSchema = z.object({
  given: z.string().trim().max(200).optional(),
  surname: z.string().trim().max(200).optional(),
  prefix: optionalText(100),
  suffix: optionalText(100),
  nickname: optionalText(200),
  sex: sexInput.optional(),
  birthDate: optionalText(100),
  birthPlace: optionalText(500),
  deathDate: optionalText(100),
  deathPlace: optionalText(500),
  deceased: z.boolean().optional(),
  burialDate: optionalText(100),
  burialPlace: optionalText(500),
  confidence: z.union([z.number().int().min(1).max(10), z.null()]).optional(),
  notes: optionalText(20_000),
});

export const eventInputSchema = z.object({
  type: requiredText(32),
  subtype: optionalText(200),
  value: optionalText(2000),
  date: optionalText(100),
  place: optionalText(500),
  note: optionalText(20_000),
});
export const eventPatchSchema = eventInputSchema.partial();

export const relativeInputSchema = z.object({
  kind: z.enum(['father', 'mother', 'spouse', 'child']),
  personId: optionalText(100),
  person: personInputSchema.optional(),
  familyId: optionalText(100),
}).superRefine((value, context) => {
  if (Boolean(value.personId) === Boolean(value.person)) {
    context.addIssue({ code: 'custom', message: 'Provide exactly one of personId or person.' });
  }
  if (value.kind !== 'child' && value.familyId) {
    context.addIssue({ code: 'custom', message: 'familyId is only valid when adding a child.' });
  }
});

export const familyInputSchema = z.object({
  husbandId: optionalText(100),
  wifeId: optionalText(100),
  marriageDate: optionalText(100),
  marriagePlace: optionalText(500),
  divorceDate: optionalText(100),
  divorcePlace: optionalText(500),
  notes: optionalText(20_000),
});

export const shareInputSchema = z.object({
  label: optionalText(200),
  redactLiving: z.boolean().optional(),
  hideBirthDates: z.boolean().optional(),
  hideNotes: z.boolean().optional(),
  hidePlaces: z.boolean().optional(),
  hidePhotos: z.boolean().optional(),
  hideDocuments: z.boolean().optional(),
});

export const mediaPatchSchema = z.object({
  caption: optionalText(2000),
  date: optionalText(100),
  tags: z.array(z.string().max(200)).max(50).optional(),
  isPrimary: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
});

export function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value);
}

export function notFound(message = 'Resource not found'): ApiError {
  return new ApiError(404, 'not_found', message);
}
