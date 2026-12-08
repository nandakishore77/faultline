import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name is required").max(80),
  baseUrl: z.string().trim().url("Valid http/https baseUrl is required"),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    baseUrl: z.string().trim().url("Valid http/https baseUrl is required").optional(),
  })
  .refine((d) => d.name !== undefined || d.baseUrl !== undefined, {
    message: "Provide at least name or baseUrl",
  });

export const launchRunSchema = z.object({
  projectId: z.string().min(1, "projectId is required"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
  targetUrl: z.string().trim().url("Valid targetUrl is required"),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.any().optional(),
  probeType: z.enum(["race_burst", "payload_fuzzer", "jwt_expiry", "retry_storm"]).default("race_burst"),
  concurrency: z.coerce.number().int().min(1).max(50).default(15),
  windowMs: z.coerce.number().int().min(0).max(500).default(5),
  expectedRule: z
    .enum(["max_one_success", "no_500", "strict_401", "idempotent_single"])
    .default("max_one_success"),
});

export const recordLiveTraceSchema = z.object({
  projectId: z.string().min(1, "projectId is required"),
  flowName: z.string().trim().max(120).optional(),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
  targetUrl: z.string().trim().url("Valid targetUrl is required"),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.any().optional(),
});

export const launchWorkflowSchema = z.object({
  projectId: z.string().min(1, "projectId is required"),
  name: z.string().trim().min(1, "Workflow name is required").max(120),
  steps: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
        url: z.string().trim().url("Each step requires a valid URL"),
        headers: z.record(z.string(), z.string()).default({}),
        body: z.any().optional(),
        faultInjection: z
          .enum(["none", "drop_auth", "delay_ms", "duplicate_burst", "corrupt_field"])
          .default("none"),
        faultValue: z.coerce.number().int().min(1).max(5000).optional(),
      })
    )
    .min(2, "Workflow requires at least 2 chained steps")
    .max(10),
});

export function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        error: firstIssue ? `${firstIssue.path.join(".") || "body"}: ${firstIssue.message}` : "Validation failed",
        issues: parsed.error.issues,
      });
    }
    req.body = parsed.data;
    return next();
  };
}
