// ── GET /api/auth/me ────────────────────────────────────
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/shared/auth";

export async function GET() {
  try {
    const session = await requireAuth();
    return NextResponse.json(
      {
        success: true,
        data: session,
      }
    );
  } catch (error) {
    if ((error as Error).message === "UNAUTHORIZED") {
      return NextResponse.json(
        { success: false, error: "Chưa đăng nhập" },
        { status: 401 }
      );
    }
    console.error("GET /api/auth/me error:", error);
    return NextResponse.json(
      { success: false, error: "Lỗi máy chủ" },
      { status: 500 }
    );
  }
}
