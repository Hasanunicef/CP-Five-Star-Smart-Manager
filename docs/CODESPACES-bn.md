# GitHub Codespaces সেটআপ গাইড (বাংলা)

## ধাপ ১: Repository বানান
1. github.com এ লগইন করুন। উপরে **+ → New repository** চাপুন।
2. নাম দিন, যেমন `cp-five-star-manager`। **Public** বা **Private** বেছে **Create repository** চাপুন।
3. **uploading an existing file** লিংকে চাপুন।
4. zip খুলে ভেতরের সব ফাইল ও ফোল্ডার (`.devcontainer`, `.github`, `docs` সহ) টেনে এনে ফেলুন। **Commit changes** চাপুন।
   - ফোল্ডার সহ আপলোড না হলে Codespaces ধাপ ২ থেকে `git` ব্যবহার করে বা Codespace খুলে ফাইল টেনে দিন।

## ধাপ ২: Codespace চালু করুন
1. Repository পেজে সবুজ **Code** বাটন → **Codespaces** ট্যাব → **Create codespace on main**।
2. ১–২ মিনিট অপেক্ষা করুন। VS Code ব্রাউজারে খুলবে।
3. নিচে Terminal-এ নিজে থেকে `npm start` চলবে। পোর্ট **8080** এ অ্যাপের প্রিভিউ খুলবে।
   - না খুললে নিচে **PORTS** ট্যাবে 8080 এর পাশে globe আইকনে চাপুন।
   - Terminal বন্ধ হয়ে গেলে নিজে লিখুন: `npm start`

## ধাপ ৩: কোড বদলানো
- বাম পাশে `index.html` খুলে সম্পাদনা করুন। পেজ রিফ্রেশ করলেই নতুন রূপ দেখবেন।
- বদলের পর: বাম পাশে Source Control আইকন → বার্তা লিখুন → **Commit** → **Sync Changes**।

## ধাপ ৪: সবার জন্য লিংক (GitHub Pages)
1. Repository → **Settings → Pages**।
2. **Source** এ **GitHub Actions** বেছে নিন।
3. `main` এ প্রতিটি push এর পর অ্যাপ নিজে প্রকাশ হবে।
4. লিংক: `https://আপনার-ইউজারনেম.github.io/রিপোজিটরির-নাম/`
5. **Actions** ট্যাবে সবুজ টিক এলে প্রকাশ সম্পন্ন।

## গুরুত্বপূর্ণ
- Codespaces-এর প্রিভিউ লিংক শুধু আপনার জন্য। স্টাফ বা অন্যদের **Pages** লিংক দিন।
- Pages লিংক ও Public repository সবাই দেখতে পাবে। আসল বিক্রি, ক্রয়, ব্যাকআপ বা স্টাফ key কখনো আপলোড করবেন না।
- অ্যাপের ডেটা প্রতিটি ডিভাইসের ব্রাউজারে থাকে। নিয়মিত Setup → Backup করুন।
- Codespace ব্যবহার না করলে বন্ধ হয়ে যায়। বিনামূল্যে মাসে সীমিত ঘণ্টা মেলে। কাজ শেষে **Stop codespace** করুন।
- সম্পূর্ণ ব্যবসার ডেটা সুরক্ষিত রাখতে Repository **Private** রাখাই নিরাপদ। তবে Private repo থেকে Pages লিংক সবার জন্য খোলা অনেক সময় পেইড প্ল্যান লাগে।
