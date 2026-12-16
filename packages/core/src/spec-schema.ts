/**
 * Zod schemas for the property language (PRD v2 §10A.3). These validate what the model
 * writes; the evaluator in spec.ts has no dependencies so it can travel with a repro script.
 */

import { z } from "zod";
import type { Expr, Pred, Probe, ProbeRead, PropertyDraft, SelectStep } from "./spec.js";

const ident = z.string().min(1).max(40).regex(/^[A-Za-z][\w]*$/);

export const stepSchema: z.ZodType<SelectStep> = z
  .object({
    role: z.string().max(40).optional(),
    name: z.string().max(200).optional(),
    nameMatches: z.string().max(200).optional(),
    textMatches: z.string().max(200).optional(),
    nth: z.number().int().min(0).max(500).optional(),
    sibling: z.literal("next").optional(),
    attr: z.string().max(40).optional(),
  })
  .strict();

export const parseKindSchema = z.enum(["text", "int", "number", "money", "bool"]);

export const readSchema: z.ZodType<ProbeRead> = z
  .object({
    from: z.enum(["name", "text", "value", "all", "attr", "count"]).optional(),
    attr: z.string().max(40).optional(),
    select: z.array(stepSchema).max(6).optional(),
    regex: z.string().max(200).optional(),
    parse: parseKindSchema.optional(),
  })
  .strict();

export const probeSchema: z.ZodType<Probe> = z
  .object({
    name: ident,
    select: z.array(stepSchema).min(1).max(8),
    many: z.boolean().optional(),
    columns: z.record(ident, readSchema).optional(),
    read: readSchema.optional(),
  })
  .strict();

export const exprSchema: z.ZodType<Expr> = z.lazy(() =>
  z.union([
    z.object({ const: z.union([z.number(), z.string().max(200), z.boolean()]) }).strict(),
    z.object({ read: ident }).strict(),
    z.object({ old: ident }).strict(),
    z.object({ col: z.tuple([ident, ident]) }).strict(),
    z.object({ oldCol: z.tuple([ident, ident]) }).strict(),
    z.object({ target: z.enum(["text", "number", "money"]) }).strict(),
    z.object({ op: z.enum(["sum", "count", "min", "max", "lower", "trim", "len"]), args: z.tuple([exprSchema]) }).strict(),
    z.object({ op: z.enum(["+", "-", "*", "/"]), args: z.tuple([exprSchema, exprSchema]) }).strict(),
    z.object({ op: z.literal("zipmul"), args: z.tuple([exprSchema, exprSchema]) }).strict(),
  ]),
);

export const cmpSchema = z.enum(["eq", "ne", "lt", "le", "gt", "ge", "includes", "within"]);

export const predSchema: z.ZodType<Pred> = z.lazy(() =>
  z.union([
    z.object({ op: z.enum(["eq", "ne", "lt", "le", "gt", "ge"]), args: z.tuple([exprSchema, exprSchema]), tol: z.number().min(0).max(1000).optional() }).strict(),
    z.object({ op: z.enum(["contains", "notContains"]), args: z.tuple([exprSchema, exprSchema]) }).strict(),
    z.object({ op: z.literal("subset"), args: z.tuple([exprSchema, exprSchema]) }).strict(),
    z.object({ op: z.enum(["all", "any"]), list: exprSchema, cmp: cmpSchema, value: exprSchema }).strict(),
    z.object({ op: z.literal("sorted"), list: exprSchema, order: z.enum(["asc", "desc"]) }).strict(),
    z.object({ op: z.enum(["and", "or"]), args: z.array(predSchema).min(1).max(8) }).strict(),
    z.object({ op: z.literal("not"), args: z.tuple([predSchema]) }).strict(),
    z.object({ op: z.literal("implies"), args: z.tuple([predSchema, predSchema]) }).strict(),
  ]),
);

export const propertyKindSchema = z.enum(["invariant", "contract", "eventually", "persists"]);

export const propertyDraftSchema: z.ZodType<PropertyDraft> = z
  .object({
    claim: z.string().min(5).max(240),
    kind: propertyKindSchema,
    trigger: z.object({ actionLabel: z.string().min(1).max(200) }).strict().optional(),
    pre: predSchema.optional(),
    post: predSchema,
    withinMs: z.number().int().min(100).max(15000).optional(),
  })
  .strict()
  .refine((p) => p.kind === "invariant" || Boolean(p.trigger), { message: "contracts, eventually and persists need a trigger" });
