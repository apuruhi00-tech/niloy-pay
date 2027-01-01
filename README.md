# NiloyPay — Self-Hosted Automated Payment Gateway

একটি সম্পূর্ণ সেলফ-হোস্টেড, জিরো-ডিপেন্ডেন্সি (**Node.js v22 + built-in SQLite**) বাংলাদেশি MFS পেমেন্ট গেটওয়ে (UddoktaPay / RupantorPay কম্প্যাটিবল), যাতে রয়েছে:

- **bKash, Nagad, Rocket ও Upay সাপোর্ট** (Personal Send Money, Merchant Payment, Agent Cash Out)
- **Android SMS Forwarder Webhook (`/api/sms/webhook`)**: রিয়েল-টাইম bKash/Nagad/Rocket/Upay SMS পার্সার ও অটোমেটিক TrxID + Amount ভেরিফিকেশন
- **হোস্টেড চেকআউট পেজ (`/pay/:invoiceId`)**: মোবাইল-ফ্রেন্ডলি UI, ১-ক্লিক নম্বর ও টাকা কপি, USSD হেল্পার, লাইভ অটো-পোলিং, প্রিন্টেবল রিসিট ও অটো রিডাইরেক্ট
- **হোস্টেড পেমেন্ট লিংক (`/p/:slug`)**: ফিক্সড বা ওপেন-অ্যামাউন্ট শেয়ারেবল পেমেন্ট লিংক
- **UddoktaPay v2 / Niloy Mods কম্প্যাটিবল REST API**: `POST /api/checkout-v2`, `POST /api/verify-payment` এবং অটোমেটিক Webhook ডেলিভারি + রিট্রাই লগ
- **মার্চেন্ট ও অ্যাডমিন ড্যাশবোর্ড (`/admin`)**: ভলিউম অ্যানালিটিক্স, ইনভয়েস ম্যানেজমেন্ট, SMS সিমুলেটর, API Key ম্যানেজমেন্ট ও ব্র্যান্ড কাস্টমাইজেশন

---

## ১ ক্লিকে ফ্রি লাইভ হোস্ট করুন (Render.com)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/apuruhi00-tech/niloy-pay)

1. উপরের **Deploy to Render** বাটনে ক্লিক করুন (অথবা [render.com](https://render.com)-এ **New → Blueprint** থেকে `apuruhi00-tech/niloy-pay` সিলেক্ট করুন)।
2. **Apply** চাপুন — ১–২ মিনিটের মধ্যেই আপনার লাইভ গেটওয়ে `https://niloy-pay.onrender.com` তৈরি হয়ে যাবে।
3. লাইভ হওয়ার পর `/admin` পেজে লগইন করে **সেটিংস** থেকে অ্যাডমিন পাসওয়ার্ড পরিবর্তন করুন এবং **পেমেন্ট মেথড** থেকে আপনার নিজের bKash/Nagad/Rocket/Upay নম্বর বসিয়ে নিন।

---

## লোকাল রান করার নিয়ম

**Node.js v22+** থাকলেই কোনো `npm install` ছাড়াই চলবে:

```bash
npm start
```

ডিফল্ট পোর্ট: `3000` (`PORT=4000 npm start` দিয়ে পোর্ট বদলানো যাবে)।

## ডিফল্ট অ্যাডমিন লগইন

- **URL**: `/admin`
- **Email**: `admin@niloypay.shop`
- **Password**: `admin123` *(লাইভ করার সাথে সাথে পরিবর্তন করে নিন; অথবা এনভায়রনমেন্ট ভ্যারিয়েবল `ADMIN_EMAIL` / `ADMIN_PASSWORD` ব্যবহার করুন)*

---

## Android Gateway APK ডাউনলোড ও অটো-ভেরিফিকেশন সেটআপ

1. **[NiloyPay-Gateway.apk ডাউনলোড করুন](https://github.com/apuruhi00-tech/niloy-pay/raw/main/public/downloads/NiloyPay-Gateway.apk)** (অথবা আপনার লাইভ সাইটের `/downloads/NiloyPay-Gateway.apk`) এবং আপনার অ্যান্ড্রয়েড ফোনে ইনস্টল করুন।
2. অ্যাডমিন প্যানেলের **Android SMS অটো-ভেরিফাই** ট্যাব থেকে টোকেনসহ **Webhook URL** কপি করুন।
3. **NiloyPay Gateway** অ্যাপটি ওপেন করে:
   - **SMS পারমিশন দিন** ও **ব্যাটারি অপটিমাইজ অফ** বাটনে ক্লিক করুন।
   - কপি করা Webhook URL বক্সে পেস্ট করুন (সার্ভার URL এবং Secret Token অটোমেটিক বসে যাবে)।
   - **সেভ ও অটো-সিঙ্ক সার্ভিস চালু করুন** চাপুন এবং **কানেকশন টেস্ট** দিয়ে কনফার্ম করুন।
4. অ্যাপটির **গেটওয়ে ড্যাশবোর্ড** ট্যাব থেকে সরাসরি আপনার পুরো NiloyPay অ্যাডমিন প্যানেলও পরিচালনা করতে পারবেন।

> চাইলে `bash android-app/build-apk.sh` কমান্ড দিয়ে নিজেই সোর্স কোড ([android-app/](android-app/)) থেকে APK রিবিল্ড করতে পারবেন।

---

## Niloy Mods বা অন্য ওয়েবসাইটে কানেক্ট করার নিয়ম

আপনার **Niloy Mods** অ্যাডমিন প্যানেলের **Payment Gateway Settings**-এ গিয়ে **External Gateway** মোড অন করুন এবং বসান:
- **Gateway API URL**: `https://your-niloy-pay-domain/api/checkout-v2`
- **Gateway API Key**: NiloyPay ড্যাশবোর্ডের **API Key ও Webhooks** ট্যাব থেকে তৈরি করা `np_live_...` কী।
