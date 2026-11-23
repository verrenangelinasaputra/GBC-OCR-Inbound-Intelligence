import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Kebijakan Privasi — GBC Inbound Intelligence",
  description: "Kebijakan privasi untuk portal GBC Inbound Intelligence.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <article className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-8 shadow-sm prose prose-slate prose-sm max-w-none">
        <h1 className="text-xl font-semibold text-slate-900">Kebijakan Privasi</h1>
        <p className="text-sm text-slate-500">GBC Inbound Intelligence · Terakhir diperbarui: 23 November 2026</p>

        <section className="mt-6 space-y-3 text-sm text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">1. Ringkasan</h2>
          <p>
            Aplikasi ini digunakan secara internal oleh GBC dan mitra supplier terdaftar untuk memproses Surat
            Jalan (foto, hasil OCR, dan data operasional gudang). Kebijakan ini menjelaskan data yang kami
            proses dan bagaimana data tersebut disimpan.
          </p>

          <h2 className="text-base font-semibold text-slate-900">2. Data yang dikumpulkan</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>Akun portal: username, nama, email, gudang tujuan, dan hak akses modul.</li>
            <li>
              Dokumen operasional: gambar Surat Jalan, metadata pengiriman, hasil OCR, dan koreksi tinjauan
              gudang.
            </li>
            <li>
              Log teknis: waktu login, aktivitas upload, dan data diagnostik server yang diperlukan untuk
              keamanan dan stabilitas layanan.
            </li>
          </ul>

          <h2 className="text-base font-semibold text-slate-900">3. Penggunaan data</h2>
          <p>
            Data dipakai hanya untuk alur inbound GBC (upload, tinjauan OCR, pemetaan SKU, dan pelaporan
            operasional). Kami tidak menjual data pengguna kepada pihak ketiga.
          </p>

          <h2 className="text-base font-semibold text-slate-900">4. Penyimpanan &amp; layanan pihak ketiga</h2>
          <p>
            Data dapat disimpan di Google Workspace (Google Drive dan Google Sheets), layanan hosting (Vercel),
            dan penyedia AI/OCR (misalnya Google Gemini) sesuai konfigurasi operasional GBC. Akses dibatasi
            melalui akun terautentikasi dan hak peran.
          </p>
          <p>
            Jika Anda memberi izin OAuth Google untuk Drive pada saat setup integrasi, izin tersebut dipakai
            hanya untuk mengunggah dan membaca file Surat Jalan di folder yang ditetapkan GBC, bukan untuk
            mengakses seluruh isi Google Drive Anda di luar ruang lingkup aplikasi.
          </p>

          <h2 className="text-base font-semibold text-slate-900">5. Retensi</h2>
          <p>
            Data operasional disimpan selama diperlukan untuk proses gudang dan audit internal GBC, atau
            sampai dihapus sesuai kebijakan administrasi data perusahaan.
          </p>

          <h2 className="text-base font-semibold text-slate-900">6. Keamanan</h2>
          <p>
            Kami menggunakan login terautentikasi, pembatasan modul per pengguna, dan akses layanan cloud
            terpisah (service account / OAuth) untuk memisahkan spreadsheet dan file Drive.
          </p>

          <h2 className="text-base font-semibold text-slate-900">7. Hak pengguna &amp; pertanyaan</h2>
          <p>
            Untuk pertanyaan privasi, koreksi data akun, atau permintaan penghapusan terkait portal, hubungi:
          </p>
          <p>
            <a
              href="mailto:nomarcengkareng@gmail.com"
              className="text-blue-600 hover:underline"
            >
              nomarcengkareng@gmail.com
            </a>
          </p>

          <h2 className="text-base font-semibold text-slate-900">8. Perubahan</h2>
          <p>
            Kebijakan ini dapat diperbarui. Versi terbaru selalu tersedia di halaman ini pada alamat aplikasi
            resmi GBC.
          </p>
        </section>

        <p className="mt-8 text-sm text-slate-500">
          <Link href="/login" className="text-blue-600 hover:underline">
            Kembali ke login
          </Link>
        </p>
      </article>
    </div>
  );
}