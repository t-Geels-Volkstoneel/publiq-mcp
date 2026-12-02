import type { z } from "zod";
import type { ProblemDetails } from "../http/errors.js";

/** Thrown inside the mock to answer with an RFC 7807 problem, as the real publiq APIs do. */
export class MockProblem extends Error {
  constructor(readonly problem: ProblemDetails & { status: number }) {
    super(problem.title);
  }
}

const PROBLEM_BASE = "https://api.publiq.be/probs";

export const unauthorized = () =>
  new MockProblem({
    type: `${PROBLEM_BASE}/auth/unauthorized`,
    title: "Unauthorized",
    status: 401,
  });

export const forbidden = (detail: string) =>
  new MockProblem({
    type: `${PROBLEM_BASE}/auth/forbidden`,
    title: "Forbidden",
    status: 403,
    detail,
  });

export const notFound = (detail: string) =>
  new MockProblem({
    type: `${PROBLEM_BASE}/url/not-found`,
    title: "Not Found",
    status: 404,
    detail,
  });

export const invalidSyntax = () =>
  new MockProblem({
    type: `${PROBLEM_BASE}/body/invalid-syntax`,
    title: "Invalid body syntax",
    status: 400,
    detail: "The given request body could not be parsed as JSON.",
  });

/**
 * The `500` publiq's test environment returns for `PUT /events/{id}/price-info` when the base
 * price has no name (seen on io-test, December 2026).
 */
export const basePriceWithoutName = () =>
  new MockProblem({
    type: "about:blank",
    title: "Translated data should be an associative array with at least one value.",
    status: 500,
  });

/** The `400` for publishing a deleted event (seen on io-test, December 2026). */
export const invalidWorkflowStatusTransition = (from: string, to: string) =>
  new MockProblem({
    type: `${PROBLEM_BASE}/uitdatabank/invalid-workflow-status-transition`,
    title: "Invalid workflowStatus transition",
    status: 400,
    detail: `Cannot transition from workflowStatus "${from}" to "${to}".`,
  });

/** The `400` for a `contentUrl` publiq could not download as an image (seen on io-test). */
export const fileInvalidType = () =>
  new MockProblem({
    type: `${PROBLEM_BASE}/body/file-invalid-type`,
    title: "Invalid file type",
    status: 400,
    detail: "The file could not be downloaded correctly.",
  });

/** A `400 invalid-data` problem with one schema error per failing JSON pointer. */
export const invalidData = (schemaErrors: { jsonPointer: string; error: string }[]) =>
  new MockProblem({
    type: `${PROBLEM_BASE}/body/invalid-data`,
    title: "Invalid body data",
    status: 400,
    schemaErrors,
  });

/** Converts zod validation issues into the Entry API's `schemaErrors` format. */
function fromZodError(error: z.ZodError, pointerPrefix = ""): MockProblem {
  return invalidData(
    error.issues.map((issue) => ({
      jsonPointer: `${pointerPrefix}/${issue.path.join("/")}`,
      error: issue.message,
    })),
  );
}

/** Parses a request body against a schema, answering `400 invalid-data` like the Entry API. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) throw fromZodError(result.error);
  return result.data;
}
