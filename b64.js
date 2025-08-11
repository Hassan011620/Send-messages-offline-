import fs from "fs";
import path from "path";
import mime from "mime-types"; // npm install mime-types

const PROGRESS_PATH = "./media/b64_progress.json";
const DOWNLOADS_DIR = "./downloads";

export default {
  name: "b64video",
  command: ["b64video"],
  group: false,
  roleRequired: null,

  run: async ({ sock, msg, from }) => {
    try {
      const files = fs.readdirSync(DOWNLOADS_DIR).filter(f => !f.startsWith("."));
      if (files.length === 0)
        return await sock.sendMessage(from, { text: "❌ لا يوجد أي ملف في مجلد التنزيلات (downloads)." });

      const fileName = files[0];
      const filePath = path.join(DOWNLOADS_DIR, fileName);
      const chunkSize = 64000;
      const delay = 500;
      const burstDelay = 1000;

      const senderId = msg?.key?.participant || msg?.key?.remoteJid;
      const senderJid = senderId.includes("@") ? senderId : `${senderId}@s.whatsapp.net`;

      if (from.endsWith("@g.us")) {
        await sock.sendMessage(from, {
          text: `📬 تم إرسال الكود في الخاص إلى المستخدم الذي طلب الأمر.`,
        });
      }

      // تحميل بيانات التقدم أو إنشاؤها
      let progressData = {};
      if (fs.existsSync(PROGRESS_PATH)) {
        progressData = JSON.parse(fs.readFileSync(PROGRESS_PATH, "utf-8"));
      }

      const userKey = senderJid;
      let lastIndex = progressData[userKey]?.lastIndex || 0;
      const sentInfo = progressData[userKey]?.sentInfo || false;
      progressData[userKey] = { lastIndex, sentInfo, isCancelled: false };
      fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progressData, null, 2));

      // مراقبة طلب الإلغاء
      const cancelWatcher = sock.ev.on("messages.upsert", async (update) => {
        for (const m of update.messages || []) {
          if (
            m.key.remoteJid === senderJid &&
            m.message?.conversation?.toLowerCase().includes("إلغاء")
          ) {
            progressData[userKey].isCancelled = true;
            fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progressData, null, 2));
            await sock.sendMessage(senderJid, { text: "🛑 تم إيقاف الإرسال بناءً على طلبك." });
            sock.ev.off("messages.upsert", cancelWatcher);
            return;
          }
        }
      });

      const fileBuffer = fs.readFileSync(filePath);
      const base64String = fileBuffer.toString("base64");

      const totalParts = Math.ceil(base64String.length / chunkSize);
      const remainingParts = totalParts - lastIndex;
      const totalTime = Math.ceil((remainingParts * delay + Math.floor(remainingParts / 10) * burstDelay) / 1000);

      // إرسال معلومات بداية الإرسال
      if (!sentInfo) {
        await sock.sendMessage(senderJid, { text: "📄 يتم تجهيز الملف النصي الآن..." });

        await sock.sendMessage(senderJid, {
          text: `🕒 الوقت المتوقع لإرسال جميع الأجزاء: ${totalTime} ثانية.\n🚀 سيتم إرسال الكود في ${totalParts} جزء.\n📌 يمكنك إلغاء الإرسال بكتابة "إلغاء".`,
        });

        await sock.sendMessage(senderJid, { text: "#START\n📌 بداية الكود" });

        progressData[userKey].sentInfo = true;
        fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progressData, null, 2));
      }

      // إرسال الأجزاء
      for (let i = lastIndex; i < totalParts; i++) {
        if (progressData[userKey]?.isCancelled) break;

        const part = base64String.slice(i * chunkSize, (i + 1) * chunkSize);

        await sock.sendPresenceUpdate("composing", senderJid);
        await sock.sendMessage(senderJid, {
          text: `📦 جزء ${i + 1} / ${totalParts}:\n\n${part}`,
        });
        await sock.sendPresenceUpdate("paused", senderJid);

        progressData[userKey].lastIndex = i + 1;
        fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progressData, null, 2));

        if ((i + 1) % 10 === 0) {
          await new Promise(r => setTimeout(r, burstDelay));
        } else {
          await new Promise(r => setTimeout(r, delay));
        }
      }

      // إرسال هاشتاق النهاية وحذف بيانات التقدم
      if (!progressData[userKey]?.isCancelled) {
        await sock.sendMessage(senderJid, { text: "#END\n📌 نهاية الكود" });
        delete progressData[userKey];
      }

      fs.writeFileSync(PROGRESS_PATH, JSON.stringify(progressData, null, 2));
      sock.ev.off("messages.upsert", cancelWatcher);

      // حذف جميع الملفات من مجلد التنزيلات
      const allFiles = fs.readdirSync(DOWNLOADS_DIR);
      for (const file of allFiles) {
        try {
          fs.unlinkSync(path.join(DOWNLOADS_DIR, file));
        } catch (e) {
          console.error("خطأ في حذف الملف:", file, e);
        }
      }

      await sock.sendMessage(senderJid, {
        text: "🗑️ تم حذف جميع الملفات من مجلد downloads بنجاح.",
      });

    } catch (err) {
      console.error("❌ خطأ في b64video:", err);
      await sock.sendMessage(from, {
        text: "❌ حدث خطأ أثناء تنفيذ الأمر.",
      });
    }
  },
};