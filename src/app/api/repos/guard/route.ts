import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/serverAuth";
import { prisma } from "@/lib/prisma";
import { safeApiError } from "@/lib/apiError";
import { withPulseScope } from "@/lib/pulsescope";

async function handlePatch(request: Request) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      id?: number;
      isProtected?: boolean;
      protectionReason?: string | null;
    };

    if (typeof body.id !== "number" || typeof body.isProtected !== "boolean") {
      return NextResponse.json({ error: "Field id dan isProtected wajib diisi." }, { status: 400 });
    }

    const existing = await prisma.repository.findUnique({
      where: { id: body.id },
    });

    if (!existing) {
      return NextResponse.json({ error: "Repository tidak ditemukan." }, { status: 404 });
    }

    if (existing.isPrivate && body.isProtected === false) {
      return NextResponse.json(
        { error: "Repository berstatus Private dikunci permanen dan tidak bisa diubah menjadi Allowed." },
        { status: 403 }
      );
    }

    const updated = await prisma.repository.update({
      where: { id: body.id },
      data: {
        isProtected: existing.isPrivate ? true : body.isProtected,
        protectionReason: existing.isPrivate
          ? "Private repository (dilindungi otomatis)"
          : body.isProtected
          ? body.protectionReason || "Dilindungi manual oleh user"
          : null,
      },
    });

    return NextResponse.json({ ok: true, repository: updated });
  } catch (error) {
    return safeApiError(error, "Gagal memperbarui status proteksi repo.", 500);
  }
}

export const PATCH = withPulseScope("/api/repos/guard", "PATCH", handlePatch);
