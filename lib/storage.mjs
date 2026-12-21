// مكان التخزين القابل للكتابة: محليًا جذر المشروع، على Vercel المجلد المؤقت /tmp
import path from "node:path";

export const STORAGE_DIR = process.env.EGX_STORAGE_DIR || (process.env.VERCEL ? "/tmp" : process.cwd());

export const storagePath = (...parts) => path.join(STORAGE_DIR, ...parts);
