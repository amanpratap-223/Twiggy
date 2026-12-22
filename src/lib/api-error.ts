import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "./types";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: err.code,
        code: err.code,
        message: err.message,
        details: err.details ?? undefined,
      },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        code: "VALIDATION_ERROR",
        message: err.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; "),
        issues: err.errors,
      },
      { status: 400 }
    );
  }
  console.error("[twiggy-api-error]", err);
  return NextResponse.json(
    {
      error: "INTERNAL_ERROR",
      code: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unexpected server error",
    },
    { status: 500 }
  );
}

