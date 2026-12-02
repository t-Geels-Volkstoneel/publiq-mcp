/**
 * An RFC 7807 "problem details" body, the error format every publiq API uses.
 * See https://docs.publiq.be/docs/errors.
 */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  /** Present on `invalid-data` problems: one entry per failing JSON pointer. */
  schemaErrors?: { jsonPointer: string; error: string }[];
}

/** Thrown when a publiq API answers with a non-2xx status. */
export class PubliqApiError extends Error {
  override name = "PubliqApiError";

  /**
   * @param status - HTTP status code of the response.
   * @param problem - Parsed problem details, or a synthesized one when the body was not JSON.
   */
  constructor(
    readonly status: number,
    readonly problem: ProblemDetails,
  ) {
    super(describeProblem(status, problem));
  }
}

function describeProblem(status: number, problem: ProblemDetails): string {
  const lines = [`publiq API error ${status}: ${problem.title ?? "Unknown error"}`];
  if (problem.detail) lines.push(problem.detail);
  for (const schemaError of problem.schemaErrors ?? []) {
    lines.push(`- ${schemaError.jsonPointer}: ${schemaError.error}`);
  }
  if (problem.type) lines.push(`(type: ${problem.type})`);
  return lines.join("\n");
}
