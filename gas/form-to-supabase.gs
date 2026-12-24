/**
 * YSタレント求人登録フォーム → Supabase(gm_cands) 自動連携
 * =========================================================
 * 機能:
 *  1. setup() を実行すると:
 *     - 既存フォーム(インドネシア語版)の先頭に「国籍」質問を追加
 *     - 「希望月給」「夜勤(可/不可/要相談)」質問を追加
 *     - ミャンマー語版・ベトナム語版フォームを自動作成(同じ質問構成)
 *     - 3フォームすべてに回答送信トリガーを設定
 *     ※何度実行しても質問・フォーム・トリガーは重複しません(再実行OK)
 *  2. 以後、誰かがフォームに回答すると onFormSubmit() が動き、
 *     マッチング管理アプリの人材プール(Supabase gm_cands)に自動登録される
 *
 * セットアップ手順:
 *  1. https://script.google.com で「新しいプロジェクト」を作成
 *     (既存フォームの編集権限があるGoogleアカウントで!)
 *  2. このファイルの中身を全部貼り付ける
 *  3. 「プロジェクトの設定(歯車) → スクリプト プロパティ」に以下を登録する
 *     SB_EMAIL / SB_PASSWORD (アプリのログイン情報)、CHATWORK_TOKEN (任意: ANTHROPIC_API_KEY = 求人票のAI読み取り)
 *     ※コードを貼り替えてもプロパティは消えないため、以後の更新が安全になります
 *  4. testSupabaseConnection() を実行 → ログに「接続OK」が出ることを確認
 *  5. setup() を実行(権限承認が出るので許可する)
 *  6. ログに表示される各言語版のURLを控える
 */

// ===== CONFIG =====
var CONFIG = {
  // 既存のインドネシア語版フォームID
  FORM_ID_INDONESIA: "1KDRCugBoVNby5riRw16TkHu9iGj01Arhk0xLIKVL2SA",
  // Supabase(マッチング管理アプリと同じ)
  SUPABASE_URL: "https://yfqzmmiughpenrvuaymm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_MHOfAdgTIU8ITDkpSbPFeA_aJchLFOn",
  // ★認証情報はコードに書かず「プロジェクトの設定 → スクリプト プロパティ」に登録してください★
  //   必要なプロパティ: SB_EMAIL / SB_PASSWORD / CHATWORK_TOKEN (任意: ANTHROPIC_API_KEY)
  //   (コード貼り替え時に認証情報が消える事故を防ぐため。下の値は使われません)
  SB_EMAIL: "",
  SB_PASSWORD: "",
  CHATWORK_TOKEN: "",
  CHATWORK_ROOM_ID: "445043916",
  // ★週1回の募集中求人リマインダー(SP会議用)★
  SP_ROOM_ID: "",            // 送信先ルームID。空ならCHATWORK_ROOM_IDと同じルームに送る
  DIGEST_DAY: "MONDAY",      // 送信曜日: MONDAY / TUESDAY / WEDNESDAY / THURSDAY / FRIDAY
  DIGEST_HOUR: 8             // 送信時間帯(8 = 午前8〜9時の間)
  // ★求人票PDFのAI解析は Claude API。スクリプトプロパティ ANTHROPIC_API_KEY に登録(下の「求人票のAI解析」参照)★
};

// ===== 認証情報(スクリプトプロパティ優先、CONFIGはフォールバック) =====
function prop_(k) {
  return (PropertiesService.getScriptProperties().getProperty(k) || "").trim();
}
function cred_(k) {
  var v = prop_(k) || String(CONFIG[k] || "").trim();
  if (!v || v.indexOf("ここに") === 0) {
    throw new Error("認証情報 " + k + " が未設定です。Apps Scriptの「プロジェクトの設定 → スクリプト プロパティ」に " + k + " を追加してください。");
  }
  return v;
}
// 管理者(スクリプト所有者)へのエラー通知メール
function notifyAdmin_(subject, body) {
  try {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      "【在日人材求人マッチング】" + subject, body + "\n\n実行ログ: Apps Script の「実行数」で詳細を確認してください。");
  } catch (e) { Logger.log("管理者メール送信失敗: " + e); }
}
// 文字列正規化(trim、null安全)
function s_(v) { return String(v === null || v === undefined ? "" : v).trim(); }

// =====================================================================
// 翻訳データ(質問タイトル内の日本語キーワードで対応付け。並び順に依存しない)
// =====================================================================
var TRANSLATIONS = {
  id: {
    formName: null, // 既存フォームの名前は変えない
    desc: null,
    byKey: {
      nationality: { title: "Kewarganegaraan（国籍）", choices: ["Indonesia（インドネシア）", "Myanmar（ミャンマー）", "Vietnam（ベトナム）", "Lainnya（その他）"] },
      salary: { title: "Gaji Bulanan yang Diinginkan (Yen)（希望月給）", help: "Contoh: 250000 / 25万" },
      night: { title: "Kerja Shift Malam（夜勤）", choices: ["Bisa（可）", "Tidak bisa（不可）", "Perlu konsultasi（要相談）"] },
      consent: {
        title: "Persetujuan Pemberian Data Pribadi（個人情報提供への同意）",
        help: "Data pribadi yang Anda isi akan digunakan untuk pendaftaran kerja dan pencocokan lowongan, dan akan diberikan kepada perusahaan yang menawarkan pekerjaan. Apakah Anda setuju untuk memberikan data pribadi Anda?（ご回答いただいた個人情報は、お仕事のご紹介・マッチング業務の目的で利用し、紹介先企業等へ提供します。あなたの個人情報を提供することに同意しますか？同意いただけない場合は応募できません。）",
        choices: ["Setuju（同意する）"]
      }
    }
  },
  my: {
    formName: "YSタレント求人登録（ミャンマー語版）",
    desc: "【YS TALENT】ဂျပန်နိုင်ငံ အလုပ်အကိုင် လျှောက်လွှာဖောင်",
    byKey: {
      nationality: { title: "နိုင်ငံသား（国籍）", choices: ["မြန်မာ（ミャンマー）", "အင်ဒိုနီးရှား（インドネシア）", "ဗီယက်နမ်（ベトナム）", "အခြား（その他）"] },
      name: "အမည်အပြည့်အစုံ（フルネーム）",
      kana: "အမည် (Katakana ဖြင့်)（カタカナ）",
      phoneWA: "ဖုန်းနံပါတ် (Viber/WhatsApp)（携帯番号）",
      phoneJP: "ဂျပန်ဖုန်းနံပါတ်（日本の番号）",
      gender: { title: "ကျား/မ（性別）", choices: ["ကျား（男性）", "မ（女性）"] },
      domisili: { title: "လက်ရှိနေထိုင်ရာနိုင်ငံ（住んでいます）", choices: ["ဂျပန်（日本）", "မြန်မာ（ミャンマー）"] },
      address: "လက်ရှိနေရပ်လိပ်စာ（現住所）",
      currentJob: "လက်ရှိအလုပ်အကိုင်（就職）",
      company: "လက်ရှိအလုပ်လုပ်နေသော ကုမ္ပဏီအမည် (မရှိပါက「မရှိ」ဟုရေးပါ)（会社名）",
      arrival: "ဂျပန်နိုင်ငံသို့ ပထမဆုံးရောက်ရှိသည့်နေ့（来日）",
      visa: "ဗီဇာအမျိုးအစား（在留資格）",
      quals: "ရရှိထားသော အောင်လက်မှတ်များ（習得資格）",
      jp: "ဂျပန်ဘာသာစွမ်းရည် အောင်လက်မှတ်（日本語資格）",
      field: "လုပ်ကိုင်လိုသော အလုပ်အကိုင်နယ်ပယ်（就職希望）",
      desiredLoc: "အလုပ်လုပ်လိုသော ဒေသ（地域希望）",
      salary: { title: "လိုချင်သော လစာ (ယန်း)（希望月給）", help: "ဥပမာ: 250000 / 25万" },
      night: { title: "ညဆိုင်းအလုပ်（夜勤）", choices: ["ရနိုင်ပါသည်（可）", "မရနိုင်ပါ（不可）", "ဆွေးနွေးလိုပါသည်（要相談）"] },
      visaRemain: "Tokutei Ginou ကျန်ရှိသက်တမ်း（残り在留期限）",
      visaExpiry: "Zairyuu Card သက်တမ်း（在留期限）",
      jobCode: "အလုပ်ကုဒ်နံပါတ်（求人コード）",
      consent: {
        title: "ကိုယ်ရေးကိုယ်တာအချက်အလက် ပေးအပ်ခြင်းအတွက် သဘောတူညီချက်（個人情報提供への同意）",
        help: "ဖြည့်သွင်းထားသော ကိုယ်ရေးကိုယ်တာအချက်အလက်များကို အလုပ်အကိုင်မိတ်ဆက်ခြင်းနှင့် လိုက်ဖက်မှုရှာဖွေခြင်း ရည်ရွယ်ချက်ဖြင့် အသုံးပြုပြီး အလုပ်ခန့်မည့် ကုမ္ပဏီများသို့ ပေးအပ်ပါမည်။ သင်၏ ကိုယ်ရေးကိုယ်တာအချက်အလက်များ ပေးအပ်ရန် သဘောတူပါသလား။（ご回答いただいた個人情報は、お仕事のご紹介・マッチング業務の目的で利用し、紹介先企業等へ提供します。あなたの個人情報を提供することに同意しますか？同意いただけない場合は応募できません。）",
        choices: ["သဘောတူပါသည်（同意する）"]
      }
    }
  },
  vi: {
    formName: "YSタレント求人登録（ベトナム語版）",
    desc: "【YS TALENT】Phiếu đăng ký việc làm tại Nhật Bản",
    byKey: {
      nationality: { title: "Quốc tịch（国籍）", choices: ["Việt Nam（ベトナム）", "Indonesia（インドネシア）", "Myanmar（ミャンマー）", "Khác（その他）"] },
      name: "Họ và tên（フルネーム）",
      kana: "Họ và tên bằng Katakana（カタカナ）",
      phoneWA: "Số điện thoại (Zalo/WhatsApp)（携帯番号）",
      phoneJP: "Số điện thoại tại Nhật（日本の番号）",
      gender: { title: "Giới tính（性別）", choices: ["Nam（男性）", "Nữ（女性）"] },
      domisili: { title: "Nơi ở hiện tại（住んでいます）", choices: ["Nhật Bản（日本）", "Việt Nam（ベトナム）"] },
      address: "Địa chỉ hiện tại（現住所）",
      currentJob: "Công việc hiện tại（就職）",
      company: "Tên công ty đang làm việc (Nếu không có, ghi \"không có\")（会社名）",
      arrival: "Lần đầu đến Nhật（来日）",
      visa: "Loại visa（在留資格）",
      quals: "Chứng chỉ đang có（習得資格）",
      jp: "Chứng chỉ năng lực tiếng Nhật（日本語資格）",
      field: "Ngành nghề mong muốn（就職希望）",
      desiredLoc: "Khu vực mong muốn（地域希望）",
      salary: { title: "Mức lương tháng mong muốn (Yên)（希望月給）", help: "Ví dụ: 250000 / 25万" },
      night: { title: "Làm ca đêm（夜勤）", choices: ["Có thể（可）", "Không thể（不可）", "Cần trao đổi（要相談）"] },
      visaRemain: "Thời hạn còn lại của Tokutei Ginou（残り在留期限）",
      visaExpiry: "Thời hạn thẻ lưu trú（在留期限）",
      jobCode: "Mã công việc（求人コード）",
      consent: {
        title: "Đồng ý cung cấp thông tin cá nhân（個人情報提供への同意）",
        help: "Thông tin cá nhân bạn cung cấp sẽ được sử dụng cho mục đích giới thiệu việc làm và kết nối tuyển dụng, và sẽ được cung cấp cho các công ty tuyển dụng. Bạn có đồng ý cung cấp thông tin cá nhân của mình không?（ご回答いただいた個人情報は、お仕事のご紹介・マッチング業務の目的で利用し、紹介先企業等へ提供します。あなたの個人情報を提供することに同意しますか？同意いただけない場合は応募できません。）",
        choices: ["Đồng ý（同意する）"]
      }
    }
  }
};

// =====================================================================
// セットアップ(何度実行してもOK)
// =====================================================================
function setup() {
  // 1) インドネシア語版: 国籍質問(先頭)+希望月給+夜勤を追加
  var src = FormApp.openById(CONFIG.FORM_ID_INDONESIA);
  ensureNationality_(src, "id");
  ensureExtraQuestions_(src, "id");
  ensureConsent_(src, "id");
  ensureNoneHints_(src, "id");
  ensureAllRequired_(src);
  Logger.log("✅ インドネシア語版の質問を更新しました(全問必須・『なし』案内付き)");

  // 2) ミャンマー語版・ベトナム語版を作成(既にあれば再利用)+ 翻訳 + 質問追加
  var myId = ensureTranslatedCopy_("my");
  var viId = ensureTranslatedCopy_("vi");

  // 3) 習得資格・就職希望の選択肢を最新に
  updateQualFieldChoices();

  // 4) 回答送信トリガーを3フォームに設定(重複防止)
  [CONFIG.FORM_ID_INDONESIA, myId, viId].forEach(ensureTrigger_);

  Logger.log("========================================");
  Logger.log("🎉 セットアップ完了！ 回答者用URL:");
  Logger.log("インドネシア語版: " + src.getPublishedUrl());
  Logger.log("ミャンマー語版:   " + FormApp.openById(myId).getPublishedUrl());
  Logger.log("ベトナム語版:     " + FormApp.openById(viId).getPublishedUrl());
  Logger.log("========================================");
}

// =====================================================================
// 「習得資格」「就職希望」の選択肢(3言語共通)。変えたら updateQualFieldChoices を実行
// =====================================================================
var FORM_QUAL_CHOICES = [
  "[日本の資格] 介護職員初任者研修 (Shoninsha Kenshuu)", "[日本の資格] 実務者研修 (Jitsumusha Kenshuu)",
  "[日本の資格] 介護福祉士 (Kaigo Fukushishi)", "[日本の資格] 認知症介護基礎研修 (Ninchishou Kaigo Kiso Kenshuu)",
  "[日本の資格] 普通自動車免許 (Futsuu Jidousha Menkyo)", "[日本の資格] 中型自動車免許 (Chuugata Menkyo)",
  "[日本の資格] 大型自動車免許 (Oogata Menkyo)", "[日本の資格] 第二種運転免許 (Dai-nishu Menkyo)",
  "[日本の資格] フォークリフト運転技能講習 (Forklift)", "[日本の資格] 玉掛け技能講習 (Tamakake)",
  "[日本の資格] 自動車整備士 3級以上 (Jidousha Seibishi)", "[日本の資格] 調理師 (Chourishi)",
  "[日本の資格] 食品衛生責任者 (Shokuhin Eisei Sekininsha)",
  "[特定技能試験] 介護技能評価試験 (Kaigo Ginou Hyouka Shiken)", "[特定技能試験] 介護日本語評価試験 (Kaigo Nihongo Hyouka Shiken)",
  "[特定技能試験] ビルクリーニング (Building Cleaning)", "[特定技能試験] 工業製品製造業 (Kougyou Seihin Seizougyou)",
  "[特定技能試験] 建設 (Kensetsu)", "[特定技能試験] 造船・舶用工業 (Zousen / Shipbuilding)",
  "[特定技能試験] 自動車整備 (Jidousha Seibi)", "[特定技能試験] 航空 (Koukuu)", "[特定技能試験] 宿泊 (Shukuhaku)",
  "[特定技能試験] 自動車運送業 (Jidousha Unsougyou / Driver)", "[特定技能試験] 鉄道 (Tetsudou)",
  "[特定技能試験] 農業 (Nougyou)", "[特定技能試験] 漁業 (Gyogyou)",
  "[特定技能試験] 飲食料品製造業 (Inshokuryouhin Seizougyou)", "[特定技能試験] 外食業 (Gaishokugyou)",
  "[特定技能試験] 林業 (Ringyou)", "[特定技能試験] 木材産業 (Mokuzai Sangyou)",
  "[専門級・随時3級] 介護 (Senmonkyuu Kaigo)", "[専門級・随時3級] ビルクリーニング (Senmonkyuu Building Cleaning)",
  "[専門級・随時3級] 工業製品製造：機械加工・溶接・プラスチック成形など (Senmonkyuu Kougyou Seihin)",
  "[専門級・随時3級] 建設 (Senmonkyuu Kensetsu)", "[専門級・随時3級] 造船・舶用工業 (Senmonkyuu Zousen)",
  "[専門級・随時3級] 自動車整備 (Senmonkyuu Jidousha Seibi)", "[専門級・随時3級] 航空 (Senmonkyuu Koukuu)",
  "[専門級・随時3級] 宿泊 (Senmonkyuu Shukuhaku)", "[専門級・随時3級] 鉄道 (Senmonkyuu Tetsudou)",
  "[専門級・随時3級] 農業 (Senmonkyuu Nougyou)", "[専門級・随時3級] 漁業 (Senmonkyuu Gyogyou)",
  "[専門級・随時3級] 飲食料品製造：食品製造 (Senmonkyuu Shokuhin Seizou)", "[専門級・随時3級] 外食 (Senmonkyuu Gaishoku)",
  "[専門級・随時3級] 林業 (Senmonkyuu Ringyou)", "[専門級・随時3級] 木材産業 (Senmonkyuu Mokuzai)",
  "[その他] 看護師：母国の資格 (Nurse)", "[なし] 資格なし (None)"
];
var FORM_FIELD_CHOICES = [
  "介護 (Kaigo)", "ビルクリーニング (Building Cleaning)", "工業製品製造 (Kougyou Seihin Seizou/Manufaktur)",
  "建設 (Kensetsu)", "造船・舶用工業 (Zousen / Shipbuilding)", "自動車整備 (Jidousha Seibi)", "航空 (Koukuu)",
  "宿泊 (Shukuhaku)", "自動車運送業・ドライバー (Driver)", "鉄道 (Tetsudou)", "農業 (Nougyou)", "漁業 (Gyogyou)",
  "飲食料品製造 (Inshoku ryoushin seizou/PM)", "外食 (Gaishoku)", "林業 (Ringyou)", "木材産業 (Mokuzai Sangyou)",
  "技人国：通訳・事務・技術職 (Gijinkoku)"
];
var FORM_VISA_CHOICES = [
  "技能実習生 （Ginou Jisshusei）", "特定技能1号 （Tokutei Ginou 1)", "特定技能２号 (Tokutei Ginou 2)",
  "特定活動 (Tokutei Katsudou)", "留学生 (Ryuugakusei)", "技術・人文知識・国際業務 (Gijinkoku)"
];
// 3フォームの「習得資格」「就職希望」「在留資格」の選択肢を最新にする(何度実行してもよい。過去の回答は消えない)
function updateQualFieldChoices() {
  var ids = [CONFIG.FORM_ID_INDONESIA, prop_("FORM_MY"), prop_("FORM_VI")];
  ids.forEach(function (id) {
    if (!id) return;
    var form = FormApp.openById(id), done = [];
    form.getItems().forEach(function (item) {
      var key = detectKey_(item.getTitle());
      var choices = { quals: FORM_QUAL_CHOICES, field: FORM_FIELD_CHOICES, visa: FORM_VISA_CHOICES }[key];
      if (!choices) return;
      if (item.getType() === FormApp.ItemType.CHECKBOX) {
        item.asCheckboxItem().setChoiceValues(choices).showOtherOption(true);
      } else if (item.getType() === FormApp.ItemType.MULTIPLE_CHOICE) {
        item.asMultipleChoiceItem().setChoiceValues(choices).showOtherOption(true);
      } else return;
      done.push({ quals: "習得資格", field: "就職希望", visa: "在留資格" }[key] + "(" + choices.length + "件)");
    });
    Logger.log("✅ " + form.getTitle() + ": " + (done.join("・") || "対象の質問が見つかりません"));
  });
}

// 国籍質問を先頭に追加(既にあれば何もしない)
function ensureNationality_(form, lang) {
  var def = TRANSLATIONS[lang].byKey.nationality;
  var exists = form.getItems().some(function (it) { return it.getTitle().indexOf("国籍") >= 0; });
  if (exists) return;
  var item = form.addMultipleChoiceItem();
  item.setTitle(def.title).setChoiceValues(def.choices).setRequired(true);
  form.moveItem(item.getIndex(), 0);
}

// 希望月給・夜勤の質問を追加(既にあれば何もしない)。地域希望の直後に配置
function ensureExtraQuestions_(form, lang) {
  var t = TRANSLATIONS[lang].byKey;
  var titles = form.getItems().map(function (it) { return it.getTitle(); });
  var hasSalary = titles.some(function (s) { return s.indexOf("希望月給") >= 0; });
  var hasNight = titles.some(function (s) { return s.indexOf("夜勤") >= 0; });

  // 挿入位置 = 「地域希望」質問の直後(見つからなければ末尾)
  function posAfterLoc() {
    var items = form.getItems();
    for (var i = 0; i < items.length; i++) {
      if (items[i].getTitle().indexOf("地域希望") >= 0) return items[i].getIndex() + 1;
    }
    return items.length - 1;
  }

  if (!hasSalary) {
    var s = form.addTextItem();
    s.setTitle(t.salary.title).setHelpText(t.salary.help);
    form.moveItem(s.getIndex(), posAfterLoc());
  }
  if (!hasNight) {
    var n = form.addMultipleChoiceItem();
    n.setTitle(t.night.title).setChoiceValues(t.night.choices);
    // 希望月給の直後に配置
    var items = form.getItems(), pos = posAfterLoc();
    for (var i = 0; i < items.length; i++) {
      if (items[i].getTitle().indexOf("希望月給") >= 0) { pos = items[i].getIndex() + 1; break; }
    }
    form.moveItem(n.getIndex(), pos);
  }
}

// 翻訳版フォームを作成(既にあれば再利用)し、タイトル・選択肢を翻訳、質問を追加
function ensureTranslatedCopy_(lang) {
  var t = TRANSLATIONS[lang];
  var props = PropertiesService.getScriptProperties();
  var propKey = lang === "my" ? "FORM_MY" : "FORM_VI";
  var form = null;

  var existing = props.getProperty(propKey);
  if (existing) {
    try { form = FormApp.openById(existing); } catch (e) { form = null; }
  }
  if (!form) {
    var copy = DriveApp.getFileById(CONFIG.FORM_ID_INDONESIA).makeCopy(t.formName);
    form = FormApp.openById(copy.getId());
    props.setProperty(propKey, form.getId());
    Logger.log("✅ " + t.formName + " を新規作成しました");
  } else {
    Logger.log(t.formName + " は作成済み → 質問を更新します");
  }

  form.setTitle(t.formName);
  form.setDescription(t.desc);

  // 各質問を日本語キーワードで判定して翻訳(並び順に依存しない)
  form.getItems().forEach(function (item) {
    var key = detectKey_(item.getTitle());
    if (!key || !t.byKey[key]) return;
    var def = t.byKey[key];
    if (typeof def === "string") {
      item.setTitle(def);
    } else {
      item.setTitle(def.title);
      if (def.help) item.setHelpText(def.help);
      if (def.choices && item.getType() === FormApp.ItemType.MULTIPLE_CHOICE) {
        item.asMultipleChoiceItem().setChoiceValues(def.choices);
      }
    }
  });

  // 国籍・希望月給・夜勤・同意確認がまだ無ければ追加 → 全問必須化
  ensureNationality_(form, lang);
  ensureExtraQuestions_(form, lang);
  ensureConsent_(form, lang);
  ensureNoneHints_(form, lang);
  ensureAllRequired_(form);
  publishForm_(form, t.formName);
  return form.getId();
}

// 個人情報提供への同意質問をフォーム最下部に設置。
// 「同意する」にチェックしないと送信できない形式(チェックボックス必須)。
// 旧形式(同意する/同意しないのラジオボタン)が残っていたら作り直す。
function ensureConsent_(form, lang) {
  var def = TRANSLATIONS[lang].byKey.consent;
  var existing = null;
  form.getItems().forEach(function (it) { if (!existing && it.getTitle().indexOf("同意") >= 0) existing = it; });
  if (existing && existing.getType() === FormApp.ItemType.CHECKBOX) {
    existing.asCheckboxItem().setTitle(def.title).setHelpText(def.help).setChoiceValues(def.choices).setRequired(true);
    return;
  }
  if (existing) form.deleteItem(existing.getIndex()); // 旧ラジオ形式は削除して作り直し
  var item = form.addCheckboxItem();
  item.setTitle(def.title).setHelpText(def.help).setChoiceValues(def.choices).setRequired(true);
  // 追加した質問は自動的に最下部に入る(移動不要)
}

// 「ない場合は『なし』と記入」の案内を該当質問に付ける(全問必須化に伴う運用)
var NONE_HINT = {
  id: 'Jika tidak ada, tulis "tidak ada"（ない場合は「tidak ada」と記入してください）',
  my: 'မရှိပါက「မရှိ」ဟုရေးပါ（ない場合は「မရှိ」と記入してください）',
  vi: 'Nếu không có, ghi "không có"（ない場合は「không có」と記入してください）'
};
function ensureNoneHints_(form, lang) {
  var hint = NONE_HINT[lang];
  var targets = ["日本の番号", "求人コード", "残り在留期限", "会社名"];
  form.getItems().forEach(function (it) {
    var title = it.getTitle();
    var isTarget = targets.some(function (k) { return title.indexOf(k) >= 0; });
    if (isTarget && it.getType() === FormApp.ItemType.TEXT) {
      it.asTextItem().setHelpText(hint);
    }
  });
}

// フォームの全質問を必須にする
function ensureAllRequired_(form) {
  var T = FormApp.ItemType;
  form.getItems().forEach(function (it) {
    var q = null, t = it.getType();
    if (t === T.TEXT) q = it.asTextItem();
    else if (t === T.PARAGRAPH_TEXT) q = it.asParagraphTextItem();
    else if (t === T.MULTIPLE_CHOICE) q = it.asMultipleChoiceItem();
    else if (t === T.CHECKBOX) q = it.asCheckboxItem();
    else if (t === T.LIST) q = it.asListItem();
    else if (t === T.DATE) q = it.asDateItem();
    else if (t === T.DATETIME) q = it.asDateTimeItem();
    if (q) q.setRequired(true);
  });
}

// フォームを公開状態にする(未公開だと回答者URLが「ページがありません」になる)
function publishForm_(form, name) {
  try {
    if (typeof form.isPublished === "function" && !form.isPublished()) {
      form.setPublished(true);
      Logger.log("📢 " + name + " を公開しました");
    }
  } catch (e) {
    Logger.log("⚠️ " + name + " の自動公開に失敗しました。フォームの編集画面を開き、右上の「公開」ボタンを押してください。(" + e + ")");
  }
  try { form.setAcceptingResponses(true); } catch (e) {}
}

// トリガー設定(重複防止)
function ensureTrigger_(formId) {
  var exists = ScriptApp.getProjectTriggers().some(function (tr) {
    return tr.getHandlerFunction() === "onFormSubmit" && tr.getTriggerSourceId() === formId;
  });
  if (!exists) {
    ScriptApp.newTrigger("onFormSubmit").forForm(formId).onFormSubmit().create();
    Logger.log("トリガー設定: " + formId);
  }
}

// =====================================================================
// 回答送信時の処理
// =====================================================================
function onFormSubmit(e) {
  try {
    var responses = e.response.getItemResponses();
    var a = {};   // フィールドキー → 回答
    responses.forEach(function (ir) {
      var key = detectKey_(ir.getItem().getTitle());
      if (key) a[key] = ir.getResponse();
    });

    var cand = buildCandidate_(a, e.source.getTitle());
    insertToSupabase_(cand);
    Logger.log("✅ 人材プールに登録: " + cand.name);
    notifyHighMatches_(cand); // マッチ率80%以上の求人があればChatworkに通知(失敗しても登録は成立)
  } catch (err) {
    Logger.log("❌ エラー: " + err + "\n" + (err.stack || ""));
    notifyAdmin_("フォーム連携エラー(人材が登録されていません)",
      "フォーム: " + (e && e.source ? e.source.getTitle() : "不明") + "\n" +
      "エラー: " + err + "\n\n" +
      "回答はGoogleフォーム側に残っています。原因解消後に backfillSince20261015_preview() → _run() で再取込できます。");
    throw err; // 失敗として記録させる
  }
}

// 質問タイトル(日本語部分)からフィールドを判定
function detectKey_(title) {
  if (title.indexOf("国籍") >= 0) return "nationality";
  if (title.indexOf("フルネーム") >= 0) return "name";
  if (title.indexOf("カタカナ") >= 0) return "kana";
  if (title.indexOf("日本の番号") >= 0) return "phoneJP";
  if (title.indexOf("携帯番号") >= 0) return "phoneWA";
  if (title.indexOf("性別") >= 0) return "gender";
  if (title.indexOf("住んでいます") >= 0) return "domisili";
  if (title.indexOf("現住所") >= 0) return "address";
  if (title.indexOf("希望月給") >= 0) return "salary";
  if (title.indexOf("夜勤") >= 0) return "night";
  if (title.indexOf("就職希望") >= 0) return "field";      // 「就職」より先に判定
  if (title.indexOf("就職") >= 0) return "currentJob";
  if (title.indexOf("会社名") >= 0) return "company";
  if (title.indexOf("来日") >= 0) return "arrival";
  if (title.indexOf("在留資格") >= 0) return "visa";
  if (title.indexOf("習得資格") >= 0) return "quals";
  if (title.indexOf("日本語資格") >= 0) return "jp";
  if (title.indexOf("地域希望") >= 0) return "desiredLoc";
  if (title.indexOf("残り在留期限") >= 0) return "visaRemain"; // 「在留期限」より先に判定
  if (title.indexOf("在留期限") >= 0) return "visaExpiry";
  if (title.indexOf("求人コード") >= 0) return "jobCode";
  if (title.indexOf("同意") >= 0) return "consent";
  return null;
}

// アプリの人材データ形式に変換(createdAtIso省略時は現在時刻)
function buildCandidate_(a, formTitle, createdAtIso) {
  var memo = [];
  function addMemo(label, v) {
    if (v && String(v).trim()) memo.push(label + ": " + (Array.isArray(v) ? v.join("、") : v));
  }
  addMemo("📋 応募フォーム", formTitle);
  addMemo("WhatsApp/現地携帯", a.phoneWA);
  addMemo("居住地", a.domisili);
  addMemo("現住所", a.address);
  addMemo("現在の仕事", a.currentJob);
  addMemo("会社名", a.company);
  addMemo("来日時期", a.arrival);
  addMemo("在留資格(原文)", a.visa);
  addMemo("保有資格(原文)", a.quals);
  addMemo("日本語資格(原文)", a.jp);
  addMemo("就職希望分野", a.field);
  addMemo("希望月給(原文)", a.salary);
  addMemo("残り在留期限", a.visaRemain);
  addMemo("求人コード", a.jobCode);
  addMemo("個人情報提供への同意", mapConsent_(a.consent));

  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    name: s_(a.name) || "(氏名未入力)",
    kana: s_(a.kana),
    nationality: s_(mapNationality_(a.nationality)),
    birth: "",
    gender: mapGender_(a.gender),
    visa: mapVisa_(a.visa),
    visaExpiry: s_(a.visaExpiry),
    jpLevel: mapJpLevel_(a.jp),
    fields: textFields_(Array.isArray(a.field) ? a.field.join("、") : a.field),
    quals: mapQuals_(a.quals),
    expYears: "",
    desiredLoc: s_(a.desiredLoc),
    desiredSalary: parseSalary_(a.salary),
    night: mapNight_(a.night),
    phone: s_(a.phoneJP) || s_(a.phoneWA),
    email: "",
    phoneLocal: s_(a.phoneWA),
    residence: mapResidence_(a.domisili),
    arrivalDate: s_(a.arrival),
    address: s_(a.address),
    currentJob: s_(a.currentJob),
    currentCompany: s_(a.company),
    visaRemain: s_(a.visaRemain),
    appliedJobCode: s_(a.jobCode),
    consent: mapConsent_(a.consent),
    status: "未マッチ",
    sourceJob: "",
    memo: memo.join("\n"),
    createdAt: createdAtIso || new Date().toISOString()
  };
}

function mapNationality_(v) {
  if (!v) return "";
  v = String(v);
  if (v.indexOf("インドネシア") >= 0 || v.indexOf("Indonesia") >= 0) return "インドネシア";
  if (v.indexOf("ミャンマー") >= 0 || v.indexOf("Myanmar") >= 0) return "ミャンマー";
  if (v.indexOf("ベトナム") >= 0 || v.indexOf("Việt Nam") >= 0 || v.indexOf("Vietnam") >= 0) return "ベトナム";
  return v; // その他は原文のまま
}

// 居住国の回答(各言語)を日本語に(アプリの normResidence と同じ)
function mapResidence_(v) {
  v = s_(v);
  if (!v) return "";
  if (/日本|Jepang|Japan|Nhật|ဂျပန်/i.test(v)) return "日本";
  if (/インドネシア|Indonesia/i.test(v)) return "インドネシア";
  if (/ミャンマー|Myanmar|မြန်မာ/i.test(v)) return "ミャンマー";
  if (/ベトナム|Việt|Vietnam/i.test(v)) return "ベトナム";
  return v;
}

function mapGender_(v) {
  if (!v) return "";
  v = String(v);
  if (v.indexOf("男性") >= 0 || v.indexOf("Laki") >= 0) return "男性";
  if (v.indexOf("女性") >= 0 || v.indexOf("Perempuan") >= 0) return "女性";
  return "";
}

function mapVisa_(v) {
  if (!v) return "";
  v = String(v);
  if (v.indexOf("技能実習") >= 0) return "技能実習";
  if (v.indexOf("特定技能1") >= 0 || v.indexOf("特定技能１") >= 0) return "特定技能1号";
  if (v.indexOf("特定技能2") >= 0 || v.indexOf("特定技能２") >= 0) return "特定技能2号";
  if (v.indexOf("特定活動") >= 0) return "特定活動";
  if (v.indexOf("留学") >= 0) return "留学";
  if (v.indexOf("技術・人文") >= 0 || v.indexOf("技人国") >= 0 || /gijinkoku/i.test(v)) return "技術・人文知識・国際業務";
  if (v.indexOf("永住者の配偶者") >= 0) return "永住者の配偶者等";
  if (v.indexOf("日本人の配偶者") >= 0) return "日本人の配偶者等";
  if (v.indexOf("永住") >= 0) return "永住者";
  if (v.indexOf("定住") >= 0) return "定住者";
  if (v.indexOf("家族滞在") >= 0) return "家族滞在";
  return "その他"; // 不明なもの(原文はメモに残る)
}

function mapJpLevel_(arr) {
  if (!arr) return "";
  var s = Array.isArray(arr) ? arr.join(",") : String(arr);
  var levels = ["N1", "N2", "N3", "N4", "N5"];
  for (var i = 0; i < levels.length; i++) {
    if (s.indexOf(levels[i]) >= 0) return levels[i]; // 最上位を採用
  }
  if (s.indexOf("JFT") >= 0) return "JFT-Basic"; // JLPT未取得でJFT合格の場合(N4相当)
  return "";
}

// フォームの資格選択肢 → アプリの資格名
// 今の選択肢は「[グループ] 名称 (ローマ字)」。以前の選択肢(グループなし)にも対応する
var QUAL_MAP = [
  ["介護技能実習評価試験", "専門級(介護)"], ["食品製造技能実習評価試験", "専門級(飲食料品製造)"],
  ["機械加工技能実習評価試験", "専門級(工業製品製造)"], ["溶接技能実習評価試験", "専門級(工業製品製造)"],
  ["建設技能実習評価試験", "専門級(建設)"], ["専門級（介護）", "専門級(介護)"], ["専門級（食品製造）", "専門級(飲食料品製造)"],
  ["専門級（プラスチック成形）", "専門級(工業製品製造)"], ["専門級（溶接）", "専門級(工業製品製造)"],
  ["介護技能評価試験", "介護技能評価試験合格"], ["介護日本語評価試験", "介護日本語評価試験合格"],
  ["初任者研修", "初任者研修"], ["実務者研修", "実務者研修"], ["介護福祉士", "介護福祉士"], ["認知症", "認知症介護基礎研修"],
  ["普通自動車免許", "普通自動車免許"], ["中型自動車免許", "中型自動車免許"], ["大型自動車免許", "大型自動車免許"],
  ["第二種", "第二種運転免許"], ["フォークリフト", "フォークリフト運転技能講習"], ["玉掛け", "玉掛け技能講習"],
  ["自動車整備士", "自動車整備士(3級以上)"], ["調理師", "調理師"], ["食品衛生責任者", "食品衛生責任者"], ["看護師", "看護師(母国)"],
  ["飲食料品製造", "特定技能試験(飲食料品製造)"], ["工業製品製造", "特定技能試験(工業製品製造)"], ["外食", "特定技能試験(外食)"]
];
// 選択肢の文字から分野名を探す(長い名前から順に)
function qualFieldIn_(v) {
  var order = SSW_FIELDS_.slice().sort(function (a, b) { return b.length - a.length; }); // 定義はこのファイルの後半
  for (var i = 0; i < order.length; i++) if (v.indexOf(order[i]) >= 0) return order[i];
  return "";
}
function mapQual_(v) {
  v = String(v || "").trim();
  if (!v || v.indexOf("[なし]") === 0 || v.indexOf("資格なし") >= 0) return "";
  if (v.indexOf("[特定技能試験]") === 0) {
    if (v.indexOf("介護日本語") >= 0) return "介護日本語評価試験合格";
    if (v.indexOf("介護技能") >= 0) return "介護技能評価試験合格";
    var f1 = qualFieldIn_(v);
    return f1 ? "特定技能試験(" + f1 + ")" : "その他資格";
  }
  if (v.indexOf("[専門級") === 0) {
    var f2 = qualFieldIn_(v);
    return f2 ? "専門級(" + f2 + ")" : "その他資格";
  }
  for (var i = 0; i < QUAL_MAP.length; i++) if (v.indexOf(QUAL_MAP[i][0]) >= 0) return QUAL_MAP[i][1];
  return "その他資格"; // どれにも該当しないもの(原文はメモに残る)
}
function mapQuals_(arr) {
  if (!arr) return [];
  var list = Array.isArray(arr) ? arr : [String(arr)];
  var out = [];
  list.forEach(function (v) { var q = mapQual_(v); if (q) push_(out, q); });
  return out;
}
function push_(arr, v) { if (arr.indexOf(v) < 0) arr.push(v); }

// 希望月給の回答を「万円」の数値に変換
// 例: "250000"→25 / "25万"→25 / "25"→25 / "¥230,000"→23
function parseSalary_(v) {
  if (!v) return null;
  // 全角数字→半角
  var s = String(v).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  var m = s.replace(/[,，¥￥\s]/g, "").match(/\d+(\.\d+)?/);
  if (!m) return null;
  var n = parseFloat(m[0]);
  if (s.indexOf("万") >= 0) return Math.round(n);   // 「25万」表記
  if (n >= 1000) return Math.round(n / 10000);      // 円表記(250000など)
  return Math.round(n);                              // 万円表記(25など)
}

// 同意の回答を日本語に変換
function mapConsent_(v) {
  if (!v) return "";
  v = String(v);
  if (v.indexOf("同意しない") >= 0) return "同意しない";
  if (v.indexOf("同意する") >= 0) return "同意する";
  return v;
}

// 夜勤の回答をアプリの選択肢(可/不可/応相談)に変換
function mapNight_(v) {
  if (!v) return "応相談";
  v = String(v);
  if (v.indexOf("不可") >= 0) return "不可";
  if (v.indexOf("要相談") >= 0 || v.indexOf("相談") >= 0) return "応相談";
  if (v.indexOf("可") >= 0) return "可";
  return "応相談";
}

// =====================================================================
// Supabase 連携
// =====================================================================
function getSbToken_() {
  var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/auth/v1/token?grant_type=password", {
    method: "post",
    contentType: "application/json",
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY },
    payload: JSON.stringify({ email: cred_("SB_EMAIL"), password: cred_("SB_PASSWORD") }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    throw new Error("Supabaseログイン失敗(" + res.getResponseCode() + "): " + res.getContentText());
  }
  return JSON.parse(res.getContentText()).access_token;
}

function insertToSupabase_(cand) {
  var token = getSbToken_();
  var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/rest/v1/gm_cands", {
    method: "post",
    contentType: "application/json",
    headers: {
      apikey: CONFIG.SUPABASE_ANON_KEY,
      Authorization: "Bearer " + token,
      Prefer: "return=minimal"
    },
    payload: JSON.stringify({ id: cand.id, data: cand, updated_at: new Date().toISOString() }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 201 && code !== 200) {
    throw new Error("Supabase登録失敗(" + code + "): " + res.getContentText());
  }
}

// 接続テスト(セットアップ前に実行推奨)
function testSupabaseConnection() {
  var token = getSbToken_();
  Logger.log("✅ 接続OK(ログイン成功)。token: " + token.slice(0, 20) + "...");
}

// =====================================================================
// Chatwork通知(マッチング成立時にアプリから呼ばれるWebアプリ)
// 使い方: エディタ右上「デプロイ」→「新しいデプロイ」→種類「ウェブアプリ」
//         アクセスできるユーザー「全員」でデプロイ → 発行されたURLをアプリに設定
// =====================================================================
function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  // アプリにログイン中の人からの依頼だけ受け付ける(URLを知っているだけの第三者は拒否)
  if (!verifyAppUser_(body.token)) return jsonOut_({ ok: false, status: 401, error: "アプリにログインし直してください" });
  // 求人票の原本をDropboxに保存
  if (body.action === "dropboxUpload") {
    try { return jsonOut_(dropboxUpload_(body.name, body.data)); }
    catch (err) { Logger.log("Dropbox保存エラー: " + err); return jsonOut_({ ok: false, error: String(err.message || err) }); }
  }
  // 新着求人をChatworkに投稿
  if (body.action === "newJob") {
    try { return jsonOut_(postNewJob_(body.job)); }
    catch (err) { Logger.log("新着求人の投稿エラー: " + err); return jsonOut_({ ok: false, error: String(err.message || err) }); }
  }
  // 求人票のAI解析リクエスト
  if (body.action === "parse") {
    return jsonOut_(parseJobWithAI_(body));
  }
  // デフォルト: マッチング成立のChatwork通知
  var msg = String(body.message || "マッチング成立！").slice(0, 2000);
  var code = sendChatwork_(msg);
  return jsonOut_({ status: code });
}
// アプリのログイン情報(Supabaseのアクセストークン)が有効か確認
function verifyAppUser_(token) {
  if (!token) return false;
  var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/auth/v1/user", {
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  return res.getResponseCode() === 200;
}

// =====================================================================
// Dropbox連携(求人票の原本を、会社のチーム用Dropboxの求人票フォルダに保存)
// スクリプトプロパティ: DROPBOX_APP_KEY / DROPBOX_APP_SECRET / DROPBOX_FOLDER(例: /求人票)
//   → dropboxStep1_showAuthUrl → DROPBOX_AUTH_CODE を追加 → dropboxStep2_connect → dropboxStep3_test
// =====================================================================
function dropboxStep1_showAuthUrl() {
  var key = cred_("DROPBOX_APP_KEY");
  Logger.log("下のURLをブラウザで開き、会社のDropboxアカウントで「許可」→ 表示されたコードを、スクリプトプロパティ DROPBOX_AUTH_CODE に貼ってください。\n" +
    "https://www.dropbox.com/oauth2/authorize?client_id=" + encodeURIComponent(key) + "&response_type=code&token_access_type=offline");
}
function dropboxStep2_connect() {
  var props = PropertiesService.getScriptProperties();
  var res = UrlFetchApp.fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "post",
    payload: { code: cred_("DROPBOX_AUTH_CODE"), grant_type: "authorization_code", client_id: cred_("DROPBOX_APP_KEY"), client_secret: cred_("DROPBOX_APP_SECRET") },
    muteHttpExceptions: true
  });
  var j = {};
  try { j = JSON.parse(res.getContentText() || "{}"); } catch (e) {}
  if (!j.refresh_token) throw new Error("接続に失敗しました(コードは1回しか使えません。Step1からやり直してください): " + res.getContentText().slice(0, 300));
  props.setProperty("DROPBOX_REFRESH_TOKEN", j.refresh_token);
  props.deleteProperty("DROPBOX_AUTH_CODE");
  CacheService.getScriptCache().remove("dbx_token");
  Logger.log("✅ Dropboxに接続しました。続けて dropboxStep3_test を実行してください。\n" +
    "※この後スクリプトプロパティを編集するときは、設定ページを開き直してから(古い画面のまま保存すると接続情報が消えます)");
}
// 接続確認(書き込みはしない): 保存先フォルダの中身の件数を表示。フォルダ未設定ならトップのフォルダ名を一覧表示
// 保存先フォルダ。DropboxのページのURL(https://www.dropbox.com/home/...)を貼っても読み取る
function dropboxFolder_() {
  var f = prop_("DROPBOX_FOLDER");
  var m = f.match(/^https?:\/\/(?:www\.)?dropbox\.com\/home(\/[^?#]*)?/);
  if (m) f = decodeURIComponent(m[1] || "");
  return f.replace(/\/+$/, "");
}
function dropboxStep3_test() {
  var folder = dropboxFolder_();
  var props = PropertiesService.getScriptProperties();
  var r = null, tried = [];
  // チーム全体を基準にした場所か、自分のフォルダを基準にした場所かを順に試す
  ["team", "home"].some(function (mode) {
    props.setProperty("DROPBOX_ROOT_MODE", mode);
    try { r = dropboxApi_("files/list_folder", { path: folder, limit: 200 }); return true; }
    catch (e) { tried.push(mode + ": " + String(e.message).slice(0, 200)); return false; }
  });
  if (!r) throw new Error("保存先フォルダが見つかりません: " + folder + "\n" + tried.join("\n"));
  if (!folder) {
    Logger.log("DROPBOX_FOLDER が未設定です。トップにあるフォルダ:\n" +
      r.entries.filter(function (x) { return x[".tag"] === "folder"; }).map(function (x) { return "  " + x.path_display; }).join("\n") +
      "\n保存先を DROPBOX_FOLDER に「/フォルダ名」の形で設定してください。");
    return;
  }
  Logger.log("✅ 保存先フォルダ " + folder + " を確認しました(基準: " + prop_("DROPBOX_ROOT_MODE") + "、ファイル・フォルダ " + r.entries.length + (r.has_more ? "件以上" : "件") + ")");
}
// アクセストークン(4時間有効)を発行してキャッシュ
function dropboxToken_() {
  var cache = CacheService.getScriptCache();
  var t = cache.get("dbx_token");
  if (t) return t;
  var res = UrlFetchApp.fetch("https://api.dropboxapi.com/oauth2/token", {
    method: "post",
    payload: { grant_type: "refresh_token", refresh_token: cred_("DROPBOX_REFRESH_TOKEN"), client_id: cred_("DROPBOX_APP_KEY"), client_secret: cred_("DROPBOX_APP_SECRET") },
    muteHttpExceptions: true
  });
  var j = {};
  try { j = JSON.parse(res.getContentText() || "{}"); } catch (e) {}
  if (!j.access_token) throw new Error("Dropboxとの接続が切れています(" + res.getResponseCode() + ")。管理者がApps Scriptで dropboxStep1 から接続し直してください。" + (prop_("DROPBOX_REFRESH_TOKEN") ? "" : "(DROPBOX_REFRESH_TOKEN がありません)"));
  cache.put("dbx_token", j.access_token, Math.min(3 * 3600, (j.expires_in || 14400) - 600));
  return j.access_token;
}
// チーム用Dropboxでは、チームフォルダを含むルートを基準にする
function dropboxPathRoot_() {
  if (prop_("DROPBOX_ROOT_MODE") === "home") return "";
  var cache = CacheService.getScriptCache();
  var v = cache.get("dbx_root");
  if (v !== null) return v;
  var res = UrlFetchApp.fetch("https://api.dropboxapi.com/2/users/get_current_account", {
    method: "post", headers: { Authorization: "Bearer " + dropboxToken_() }, muteHttpExceptions: true
  });
  var info = (JSON.parse(res.getContentText() || "{}").root_info) || {};
  v = info.root_namespace_id && info.root_namespace_id !== info.home_namespace_id
    ? JSON.stringify({ ".tag": "root", "root": info.root_namespace_id }) : "";
  cache.put("dbx_root", v, 21600);
  return v;
}
function dropboxHeaders_(extra) {
  var h = { Authorization: "Bearer " + dropboxToken_() };
  var root = dropboxPathRoot_();
  if (root) h["Dropbox-API-Path-Root"] = root;
  for (var k in (extra || {})) h[k] = extra[k];
  return h;
}
function dropboxApi_(endpoint, args) {
  var res = UrlFetchApp.fetch("https://api.dropboxapi.com/2/" + endpoint, {
    method: "post", contentType: "application/json", headers: dropboxHeaders_(), payload: JSON.stringify(args), muteHttpExceptions: true
  });
  var text = res.getContentText();
  if (res.getResponseCode() !== 200) {
    var err = new Error("Dropbox " + endpoint + " " + res.getResponseCode() + ": " + text.slice(0, 300));
    err.body = text;
    throw err;
  }
  return JSON.parse(text);
}
// Dropbox-API-Arg ヘッダーには日本語をそのまま書けないため \uXXXX 形式にする
function asciiJson_(obj) {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (c) { return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4); });
}
function dropboxUpload_(name, base64) {
  var folder = dropboxFolder_();
  if (!folder) throw new Error("保存先フォルダ(DROPBOX_FOLDER)が未設定です");
  name = s_(name).replace(/[\\\/]/g, "／") || ("求人票_" + Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyyMMdd_HHmmss") + ".pdf");
  var res = UrlFetchApp.fetch("https://content.dropboxapi.com/2/files/upload", {
    method: "post",
    contentType: "application/octet-stream",
    headers: dropboxHeaders_({ "Dropbox-API-Arg": asciiJson_({ path: folder + "/" + name, mode: "add", autorename: true }) }),
    payload: Utilities.base64Decode(base64),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("Dropboxへの保存に失敗しました(" + res.getResponseCode() + "): " + res.getContentText().slice(0, 200));
  var path = JSON.parse(res.getContentText()).path_display;
  var url;
  try {
    url = dropboxApi_("sharing/create_shared_link_with_settings", { path: path }).url;
  } catch (e) {
    // 既にリンクがある場合(同じ内容のファイルを再保存したときなど)はそれを使う
    try { url = JSON.parse(e.body).error.shared_link_already_exists.metadata.url; } catch (e2) {}
    if (!url) {
      var m = (e.body || "").match(/"url":\s*"((?:[^"\\]|\\.)+)"/);
      if (!m) throw e;
      url = JSON.parse('"' + m[1] + '"'); // \u0026 などのエスケープを戻す
    }
  }
  Logger.log("📁 Dropboxに保存: " + path);
  return { ok: true, url: url, path: path };
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sendChatwork_(msg, roomId) {
  var token = prop_("CHATWORK_TOKEN") || String(CONFIG.CHATWORK_TOKEN || "").trim();
  if (!token || token.indexOf("ここに") === 0) {
    Logger.log("⚠️ CHATWORK_TOKEN未設定のため通知をスキップしました(スクリプトプロパティに追加してください)");
    return 0;
  }
  var res = UrlFetchApp.fetch("https://api.chatwork.com/v2/rooms/" + (roomId || CONFIG.CHATWORK_ROOM_ID) + "/messages", {
    method: "post",
    headers: { "X-ChatWorkToken": token },
    payload: { body: msg },
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200) Logger.log("❌ Chatwork送信失敗(" + code + "): " + res.getContentText());
  return code;
}

// ===== 新着求人のChatwork投稿 =====
// 投稿先: スクリプトプロパティ NEWJOB_ROOM_ID(未設定なら CHATWORK_ROOM_ID と同じルーム)
// Chatworkの特殊タグ(全員宛て・囲み枠など)は求人の文字から取り除く
function cwSafe_(v) {
  return String(v == null ? "" : v)
    .replace(/\[(\/?)(toall|to|rp|info|title|code|hr|qt|piconname|picon|preview|download|task)(:[^\]]*)?\]/gi, "")
    .replace(/\s+/g, " ").trim().slice(0, 200);
}
// 求人の営業担当(問い合わせ先として通知に載せる)
function salesOf_(j) { return cwSafe_(j.sales) || "未入力"; }
function buildNewJobMessage_(j) {
  j = j || {};
  var sal = j.salaryMin ? (j.salaryMax ? j.salaryMin + "〜" + j.salaryMax + "万円" : j.salaryMin + "万円〜") : "未記入";
  var lines = [
    "営業担当: " + salesOf_(j) + (cwSafe_(j.cs) ? " ／ CS担当: " + cwSafe_(j.cs) : ""),
    "求人名: " + (cwSafe_(j.title) || "未記入"),
    "企業・施設: " + (cwSafe_(j.company) || "未記入"),
    j.jobCode ? "求人ID: " + cwSafe_(j.jobCode) : "",
    "分野: " + (cwSafe_(j.jobType) || "未記入"),
    "勤務地: " + (cwSafe_(j.location) || "未記入"),
    "月給: " + sal,
    "受入在留資格: " + ((j.visas || []).map(cwSafe_).join("・") || "未記入"),
    "日本語: " + (j.jpLevel ? cwSafe_(j.jpLevel) + "以上" : "不問・未記入"),
    "夜勤: " + (cwSafe_(j.night) || "未確認"),
    "募集人数: " + (j.headcount ? j.headcount + "名" : "未記入"),
    "ステータス: " + (cwSafe_(j.status) || "未設定"),
    "求人票(Dropbox): " + (/^https:\/\//.test(String(j.sourceUrl || "")) ? String(j.sourceUrl).slice(0, 500) : "未登録")
  ].filter(Boolean);
  return "[info][title]📋 新着求人が登録されました[/title]" + lines.join("\n") +
    "\n[hr]" + (cwSafe_(j.sales) ? "この求人のお問い合わせは、営業担当の" + cwSafe_(j.sales) + "さんへお願いします。" : "営業担当が未入力です。登録した方は、アプリの求人プールで入力してください。") +
    "\nマッチングアプリ: https://seijj08.github.io/jinzai-matching/[/info]";
}
function postNewJob_(job) {
  if (!job || !job.company) return { ok: false, error: "求人の内容がありません" };
  var code = sendChatwork_(buildNewJobMessage_(job), prop_("NEWJOB_ROOM_ID") || CONFIG.CHATWORK_ROOM_ID);
  return code === 200 ? { ok: true } : { ok: false, error: code === 0 ? "CHATWORK_TOKEN未設定" : "Chatwork送信失敗(" + code + ")" };
}

// Chatwork接続テスト(トークン設定後に実行推奨)
function testChatwork() {
  var code = sendChatwork_("マッチング成立！(接続テスト)");
  Logger.log(code === 200 ? "✅ Chatwork送信OK！チャットを確認してください" : "❌ 送信失敗(" + code + ")。トークンとルームIDを確認してください");
}

// =====================================================================
// 週1回: 募集中求人の確認リマインダー(SP会議用)
// 有効化: setupWeeklyDigest() を1回実行(以後、毎週自動送信)
// =====================================================================
function weeklyJobDigest() {
  var token = getSbToken_();
  var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/rest/v1/gm_jobs?select=data", {
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("求人取得失敗(" + res.getResponseCode() + "): " + res.getContentText());

  var jobs = JSON.parse(res.getContentText()).map(function (r) { return r.data; })
    .filter(isOpenJob_);

  var msg;
  if (!jobs.length) {
    msg = "[info][title]📋 SP会議用: 募集中求人の確認リスト[/title]現在「急募」「募集中」の求人はありません。[/info]";
  } else {
    // 未確認が長い順に並べる
    jobs.sort(function (a, b) { return jobDays_(b) - jobDays_(a); });
    var lines = jobs.map(function (j) {
      var days = jobDays_(j);
      var mark = days >= 14 ? "🔴" : (days >= 7 ? "⚠" : "・");
      var checked = j.lastChecked ? fmtDateJp_(j.lastChecked) : "未確認";
      return mark + " " + (j.status === "急募" ? "【急募】" : "") + (j.jobCode ? j.jobCode + " " : "") + j.title + "（" + j.company + (j.location ? " / " + j.location : "") + "）担当: " + salesOf_(j) + " / 最終確認: " + checked;
    });
    msg = "[info][title]📋 SP会議用: 募集中求人の確認リスト[/title]" +
      "現在「急募」「募集中」の求人は " + jobs.length + " 件です。\n" +
      "（🔴=14日以上未確認 / ⚠=7日以上未確認）\n\n" +
      lines.join("\n") + "\n\n" +
      "求人のお問い合わせは、それぞれの担当へお願いします。\n" +
      "各求人がまだ募集中か確認し、アプリの求人プールで「✓ 確認済」を押してください。\n" +
      "募集が終わった求人は「編集」からステータスを「停止・クローズ」に変更してください。\n" +
      "https://seijj08.github.io/jinzai-matching/[/info]";
  }
  var code = sendChatwork_(msg, CONFIG.SP_ROOM_ID || CONFIG.CHATWORK_ROOM_ID);
  Logger.log(code === 200 ? "✅ リマインダー送信OK(" + jobs.length + "件)" : "❌ 送信失敗(" + code + ")");
}

// アプリのisOpenJobと同一: 急募・募集中を「募集中の求人」として扱う
function isOpenJob_(j) { return !!j && (j.status === "急募" || j.status === "募集中"); }

function jobDays_(j) {
  var base = j.lastChecked || j.updatedOn || j.createdAt;
  return base ? Math.floor((Date.now() - new Date(base).getTime()) / 864e5) : 9999;
}
function fmtDateJp_(iso) {
  var d = new Date(iso);
  return isNaN(d) ? "-" : Utilities.formatDate(d, "Asia/Tokyo", "yyyy/MM/dd");
}

// 週1トリガーを設定(1回実行。再実行すると曜日・時間の変更も反映)
function setupWeeklyDigest() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === "weeklyJobDigest") ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger("weeklyJobDigest").timeBased()
    .everyWeeks(1).onWeekDay(ScriptApp.WeekDay[CONFIG.DIGEST_DAY]).atHour(CONFIG.DIGEST_HOUR)
    .inTimezone("Asia/Tokyo").create();
  Logger.log("✅ 毎週 " + CONFIG.DIGEST_DAY + " " + CONFIG.DIGEST_HOUR + "時台に求人確認リマインダーを送信します");
}

// リマインダーの送信テスト(今すぐ1回送る)
function testWeeklyDigest() { weeklyJobDigest(); }

// =====================================================================
// 求人票PDFのAI解析(Claude API)。対象は求人票のみ(個人情報をほぼ含まないため)。
// 履歴書はAIに送らない方針(アプリ側も求人票のみ送信する実装)。
// =====================================================================
// スクリプトプロパティ ANTHROPIC_API_KEY に、Claude Console で発行したAPIキーを登録して使う。
// 求人票PDFは原本のまま(documentブロック)でClaudeに渡し、決まった形のJSON(構造化出力)で受け取る。
var CLAUDE_MODEL = "claude-opus-5-6";
var CLAUDE_MAX_PDF_MB = 10;

var JOB_TYPES_ = ["介護", "介護（介護福祉士）", "介護職員（施設）", "訪問介護", "デイサービス", "看護助手",
  "飲食料品製造", "工業製品製造", "自動車整備", "技人国・通訳・事務", "ビルクリーニング", "建設",
  "造船・舶用工業", "航空", "宿泊", "自動車運送業（ドライバー）", "鉄道", "農業", "漁業", "外食業",
  "林業", "木材産業", "その他"];
// ===== 資格の一覧(日本の資格 / 特定技能の評価試験 / 技能実習の専門級・随時3級) =====
// 応募フォーム(3言語)・人材プール・求人プール・マッチング判定で共通。アプリとGASで同じ内容にすること
var SSW_FIELDS_ = ["介護", "ビルクリーニング", "工業製品製造", "建設", "造船・舶用工業", "自動車整備", "航空", "宿泊",
  "自動車運送業", "鉄道", "農業", "漁業", "飲食料品製造", "外食", "林業", "木材産業"];
var SENMON_FIELDS_ = SSW_FIELDS_.filter(function (f) { return f !== "自動車運送業"; }); // 自動車運送業は技能実習の職種がない
var QUAL_GROUPS_ = [
  ["日本の資格", ["介護福祉士", "実務者研修", "初任者研修", "認知症介護基礎研修", "普通自動車免許", "中型自動車免許",
    "大型自動車免許", "第二種運転免許", "フォークリフト運転技能講習", "玉掛け技能講習", "自動車整備士(3級以上)", "調理師", "食品衛生責任者"]],
  ["特定技能の評価試験", ["介護技能評価試験合格", "介護日本語評価試験合格"].concat(
    SSW_FIELDS_.filter(function (f) { return f !== "介護"; }).map(function (f) { return "特定技能試験(" + f + ")"; }))],
  ["技能実習の専門級・随時3級", SENMON_FIELDS_.map(function (f) { return "専門級(" + f + ")"; })],
  ["その他", ["看護師(母国)", "その他資格"]]
];
var QUALS_ = [].concat.apply([], QUAL_GROUPS_.map(function (g) { return g[1]; }));
// 以前の資格名 → 今の資格名(保存済みのデータは読み込み時に読み替える。元の回答は人材のメモに残っている)
var QUAL_ALIAS_ = {
  "飲食料品製造業": "特定技能試験(飲食料品製造)", "工業製品製造業": "特定技能試験(工業製品製造)", "外食業": "特定技能試験(外食)",
  "専門級(食品製造)": "専門級(飲食料品製造)", "専門級(プラスチック成形)": "専門級(工業製品製造)", "専門級(溶接)": "専門級(工業製品製造)",
  "介護技能実習評価試験": "専門級(介護)", "食品製造技能実習評価試験": "専門級(飲食料品製造)",
  "機械加工技能実習評価試験": "専門級(工業製品製造)", "溶接技能実習評価試験": "専門級(工業製品製造)", "建設技能実習評価試験": "専門級(建設)"
};
function normQuals_(arr) {
  var out = [];
  (arr || []).forEach(function (q) { q = QUAL_ALIAS_[q] || q; if (out.indexOf(q) < 0) out.push(q); });
  return out;
}
// 資格 → 分野(希望分野が未回答の人は、保有資格から分野を判断する)
var QUAL_FIELD_ = (function () {
  var m = { "介護福祉士": "介護", "実務者研修": "介護", "初任者研修": "介護", "認知症介護基礎研修": "介護",
    "介護技能評価試験合格": "介護", "介護日本語評価試験合格": "介護", "中型自動車免許": "ドライバー", "大型自動車免許": "ドライバー",
    "第二種運転免許": "ドライバー", "自動車整備士(3級以上)": "自動車整備", "調理師": "外食" };
  SSW_FIELDS_.forEach(function (f) {
    var k = f === "自動車運送業" ? "ドライバー" : f;
    m["特定技能試験(" + f + ")"] = k; m["専門級(" + f + ")"] = k;
  });
  return m;
})();
// 求人の必須資格を満たす資格(上位の資格・試験が免除になる資格も可)
var QUAL_LADDER_ = (function () {
  var m = { "初任者研修": ["初任者研修", "実務者研修", "介護福祉士"], "実務者研修": ["実務者研修", "介護福祉士"],
    "介護技能評価試験合格": ["介護技能評価試験合格", "専門級(介護)", "介護福祉士"],
    "介護日本語評価試験合格": ["介護日本語評価試験合格", "専門級(介護)", "介護福祉士"],
    "普通自動車免許": ["普通自動車免許", "中型自動車免許", "大型自動車免許"], "中型自動車免許": ["中型自動車免許", "大型自動車免許"] };
  SENMON_FIELDS_.forEach(function (f) {
    if (f !== "介護") m["特定技能試験(" + f + ")"] = ["特定技能試験(" + f + ")", "専門級(" + f + ")"];
  });
  return m;
})();
var JOB_QUALS_ = QUALS_;
var JOB_VISAS_ = ["特定技能1号", "特定技能2号", "介護", "技能実習", "特定活動", "永住者", "定住者",
  "日本人の配偶者等", "永住者の配偶者等", "家族滞在", "留学", "技術・人文知識・国際業務", "特定活動(EPA)", "その他"];

function nullableEnum_(values) { return { anyOf: [{ type: "string", enum: values }, { type: "null" }] }; }
function nullableStr_() { return { type: ["string", "null"] }; }

var JOB_SCHEMA = {
  type: "object",
  properties: {
    title: nullableStr_(),
    company: nullableStr_(),
    jobType: nullableEnum_(JOB_TYPES_),
    location: nullableStr_(),
    salaryMin: { type: ["number", "null"] },
    salaryMax: { type: ["number", "null"] },
    reqQuals: { type: "array", items: { type: "string", enum: JOB_QUALS_ } },
    visas: { type: "array", items: { type: "string", enum: JOB_VISAS_ } },
    jpLevel: nullableEnum_(["N1", "N2", "N3", "N4", "N5"]),
    night: nullableEnum_(["なし", "あり（応相談）", "必須"]),
    headcount: { type: ["integer", "null"] },
    target: nullableStr_(),
    requirement: nullableStr_(),
    salaryNote: nullableStr_(),
    housing: nullableStr_(),
    workHours: nullableStr_(),
    appeal: nullableStr_()
  },
  required: ["title", "company", "jobType", "location", "salaryMin", "salaryMax", "reqQuals", "visas",
    "jpLevel", "night", "headcount", "target", "requirement", "salaryNote", "housing", "workHours", "appeal"],
  additionalProperties: false
};

var JOB_SYSTEM =
  "あなたは外国人材の職業紹介会社で、日本の求人票を社内の求人データベースに登録する担当者です。\n" +
  "渡された求人票(PDF・テキスト・画像)を読み、指定のJSONの各項目を埋めてください。\n" +
  "登録内容は営業担当が最後に目で確認しますが、誤った値は人材とのマッチングを狂わせるため、" +
  "求人票に書かれていない項目は推測せず null(配列は空)にしてください。\n\n" +
  "各項目のルール:\n" +
  "- title: 求人名。求人票に求人名がなければ「職種＋施設名(または会社名)」で短く作る\n" +
  "- company: 法人名・会社名・施設名(求人を出している事業所)\n" +
  "- jobType: 仕事の分野。介護施設の介護職は「介護」、訪問・デイ・看護助手は該当する項目を選ぶ。" +
  "食品工場は「飲食料品製造」、金属・樹脂・ゴム・電子部品などの工場は「工業製品製造」、" +
  "通訳・事務・技術職(技人国)は「技人国・通訳・事務」。どれにも当てはまらなければ「その他」\n" +
  "- location: 勤務地。都道府県＋市区町村まで(例: 大阪府堺市)。複数あれば「、」区切り\n" +
  "- salaryMin / salaryMax: 月給を万円の数値で(例: 230,000円→23、時給や日給しかない場合は月給換算せず null)。" +
  "上限が書かれていなければ salaryMax は null\n" +
  "- reqQuals: 応募に必須の資格・試験だけ。歓迎・優遇の資格は入れない。" +
  "特定技能の評価試験は「特定技能試験(分野)」(介護は介護技能評価試験合格・介護日本語評価試験合格)、" +
  "技能実習2号修了・専門級・随時3級は「専門級(分野)」を選ぶ\n" +
  "- visas: 受け入れ可能と書かれている在留資格だけ。「特定技能」とだけあれば特定技能1号\n" +
  "- jpLevel: 必要な日本語能力(JLPTのN1〜N5)。「N4以上」なら N4。不問・記載なしは null\n" +
  "- night: 夜勤なし→なし、夜勤あり(回数相談可など)→あり（応相談）、夜勤が必須→必須、記載なし→null\n" +
  "- headcount: 募集人数(数値)\n" +
  "- target: 対象の国籍・性別の指定(記載がなければ null)\n" +
  "- requirement / salaryNote / housing / workHours / appeal: それぞれ応募条件、給与・賞与・手当、" +
  "住居・寮・家賃補助、勤務時間・休日・残業、アピールポイントを1〜3文の日本語で要約。記載がなければ null";

function claudeKey_() {
  return prop_("ANTHROPIC_API_KEY");
}

function parseJobWithAI_(body) {
  var key = claudeKey_();
  if (!key) return { ok: false, error: "ANTHROPIC_API_KEY未設定(AI解析はスキップされ、従来の抽出が使われます)" };
  if (body.kind !== "job") return { ok: false, error: "求人票以外のAI解析は無効です" };

  var content = [];
  var pdf = String(body.pdf || "");
  if (pdf && pdf.length * 0.75 <= CLAUDE_MAX_PDF_MB * 1024 * 1024) {
    content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } });
  } else {
    (body.images || []).slice(0, 3).forEach(function (b64) {
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } });
    });
    if (body.text && String(body.text).trim()) {
      content.push({ type: "text", text: "----- 求人票テキスト -----\n" + String(body.text).slice(0, 60000) });
    }
  }
  if (!content.length) return { ok: false, error: "読み取る求人票がありません" };
  content.push({ type: "text", text: "この求人票の内容を、指定のJSONで返してください。" });

  var payload = {
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    system: JOB_SYSTEM,
    messages: [{ role: "user", content: content }],
    output_config: { effort: "low", format: { type: "json_schema", schema: JOB_SCHEMA } },
    fallbacks: "default"
  };

  // 出力がスキーマに合わずに止まった場合(schema_enforcement_failed)は1回だけ送り直す
  var last = "";
  for (var attempt = 0; attempt < 2; attempt++) {
    var r = callClaude_(key, payload);
    if (!r.ok) return r;
    var out = r.body;
    if (out.stop_reason === "end_turn") {
      var texts = (out.content || []).filter(function (b) { return b.type === "text"; });
      if (!texts.length) return { ok: false, error: "Claudeの応答が空でした" };
      try {
        var data = JSON.parse(texts[texts.length - 1].text);
        Logger.log("Claude解析OK(" + out.model + ") 入力" + (out.usage && out.usage.input_tokens) +
          "・出力" + (out.usage && out.usage.output_tokens) + "トークン");
        return { ok: true, data: data, model: out.model };
      } catch (err) {
        return { ok: false, error: "応答の解析に失敗: " + err };
      }
    }
    last = out.stop_reason;
    if (out.stop_reason !== "schema_enforcement_failed") break;
  }
  var reasons = {
    refusal: "Claudeがこの文書の処理を断りました",
    max_tokens: "応答が長すぎて途中で切れました",
    schema_enforcement_failed: "決まった形式のJSONにできませんでした"
  };
  return { ok: false, error: (reasons[last] || "想定外の停止理由") + "(" + last + ")" };
}

function callClaude_(key, payload) {
  var res;
  try {
    res = UrlFetchApp.fetch("https://api.anthropic.com/v1/messages", {
      method: "post",
      contentType: "application/json",
      headers: {
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        "anthropic-beta": "server-side-fallback-2026-07-01"
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (err) {
    return { ok: false, error: "Claudeに接続できませんでした: " + err };
  }
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code !== 200) {
    var msg = text.slice(0, 300);
    try { msg = JSON.parse(text).error.message; } catch (e) {}
    var hint = /credit balance/i.test(msg) ? "(Claude Consoleでクレジットの購入が必要です)" :
      code === 401 ? "(APIキーが正しくありません)" :
      code === 429 ? "(利用上限に達しました。少し待ってから再実行してください)" :
      code === 529 ? "(Claudeが混み合っています。少し待ってから再実行してください)" : "";
    Logger.log("Claude APIエラー " + code + ": " + msg);
    return { ok: false, error: "Claude(" + code + ")" + hint + ": " + msg };
  }
  return { ok: true, body: JSON.parse(text) };
}

// =====================================================================
// 高マッチ通知: 人材登録時にマッチ率80%以上の募集中求人があればChatworkへ
// 判定ロジックはアプリのevalMatchと同一(7条件、在留資格/日本語/分野の不適合は除外)
// =====================================================================
var JPLV_ = { "N1": 5, "N2": 4, "N3": 3, "N4": 2, "JFT-Basic": 2, "N5": 1, "": 0 };

// 勤務地正規化(アプリのlocTokensと同一ロジック)
var PREF_ROMAJI_ = { hokkaido: "北海道", aomori: "青森", iwate: "岩手", miyagi: "宮城", akita: "秋田", yamagata: "山形", fukushima: "福島", ibaraki: "茨城", tochigi: "栃木", gunma: "群馬", saitama: "埼玉", chiba: "千葉", tokyo: "東京", kanagawa: "神奈川", niigata: "新潟", toyama: "富山", ishikawa: "石川", fukui: "福井", yamanashi: "山梨", nagano: "長野", gifu: "岐阜", shizuoka: "静岡", aichi: "愛知", mie: "三重", shiga: "滋賀", kyoto: "京都", osaka: "大阪", hyogo: "兵庫", nara: "奈良", wakayama: "和歌山", tottori: "鳥取", shimane: "島根", okayama: "岡山", hiroshima: "広島", yamaguchi: "山口", tokushima: "徳島", kagawa: "香川", ehime: "愛媛", kochi: "高知", fukuoka: "福岡", saga: "佐賀", nagasaki: "長崎", kumamoto: "熊本", oita: "大分", miyazaki: "宮崎", kagoshima: "鹿児島", okinawa: "沖縄" };
var AREA_MAP_ = {
  kanto: ["東京", "神奈川", "埼玉", "千葉", "茨城", "栃木", "群馬"], "関東": ["東京", "神奈川", "埼玉", "千葉", "茨城", "栃木", "群馬"],
  kansai: ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"], kinki: ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"], "関西": ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"], "近畿": ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"],
  tokai: ["愛知", "岐阜", "三重", "静岡"], "東海": ["愛知", "岐阜", "三重", "静岡"],
  kyushu: ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島"], "九州": ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島"],
  tohoku: ["青森", "岩手", "宮城", "秋田", "山形", "福島"], "東北": ["青森", "岩手", "宮城", "秋田", "山形", "福島"],
  shikoku: ["徳島", "香川", "愛媛", "高知"], "四国": ["徳島", "香川", "愛媛", "高知"], "首都圏": ["東京", "神奈川", "埼玉", "千葉"], "一都三県": ["東京", "神奈川", "埼玉", "千葉"],
  chugoku: ["鳥取", "島根", "岡山", "広島", "山口"], "中国地方": ["鳥取", "島根", "岡山", "広島", "山口"]
};
function locTokens_(s) {
  var out = {};
  String(s || "").replace(/※.*$/gm, "").replace(/東京都/g, "東京").split(/[、,，\/／・（）()：:\s\n]+/).filter(Boolean).forEach(function (raw) {
    if (/求人票|\.pdf|国内工場|全国転勤|^等$/i.test(raw)) return;
    var lower = raw.toLowerCase();
    if (AREA_MAP_[lower]) { AREA_MAP_[lower].forEach(function (p) { out[p] = 1; }); return; }
    if (/^[a-z-]+$/.test(lower)) {
      var base = lower.replace(/-?(ken|fu|shi|si)$/, "");
      if (PREF_ROMAJI_[lower]) out[PREF_ROMAJI_[lower]] = 1;
      else if (PREF_ROMAJI_[base]) out[PREF_ROMAJI_[base]] = 1;
      return;
    }
    var t = raw === "京都" ? raw : raw.replace(/(都|府|県)$/, "");
    if (t) out[t] = 1;
  });
  return Object.keys(out);
}
// 勤務地の文章 → 都道府県の一覧。ローマ字の書き方のゆれ(Kantou/oosaka等)、地方名、都市名にも対応
var LOC_AREAS_ = {
  "北関東": ["茨城", "栃木", "群馬"], "関東": ["東京", "神奈川", "埼玉", "千葉", "茨城", "栃木", "群馬"], "首都圏": ["東京", "神奈川", "埼玉", "千葉"], "一都三県": ["東京", "神奈川", "埼玉", "千葉"],
  "関西": ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"], "近畿": ["大阪", "兵庫", "京都", "滋賀", "奈良", "和歌山"], "東海": ["愛知", "岐阜", "三重", "静岡"],
  "中部": ["愛知", "岐阜", "三重", "静岡", "新潟", "富山", "石川", "福井", "山梨", "長野"], "北陸": ["富山", "石川", "福井"], "甲信越": ["山梨", "長野", "新潟"],
  "九州": ["福岡", "佐賀", "長崎", "熊本", "大分", "宮崎", "鹿児島"], "東北": ["青森", "岩手", "宮城", "秋田", "山形", "福島"], "四国": ["徳島", "香川", "愛媛", "高知"], "中国地方": ["鳥取", "島根", "岡山", "広島", "山口"]
};
var LOC_CITIES_ = { "札幌": "北海道", "仙台": "宮城", "さいたま市": "埼玉", "横浜": "神奈川", "川崎": "神奈川", "相模原": "神奈川", "浜松": "静岡", "名古屋": "愛知", "堺市": "大阪", "神戸": "兵庫", "姫路": "兵庫", "北九州": "福岡", "伊勢崎": "群馬", "桐生": "群馬", "前橋": "群馬", "高崎": "群馬", "太田市": "群馬" };
var LOC_ROMAJI_ = { kanto: "関東", kantou: "関東", kansai: "関西", kansa: "関西", kinki: "近畿", tokai: "東海", toukai: "東海", chubu: "中部", chuubu: "中部", hokuriku: "北陸", kyushu: "九州", kyuushuu: "九州", kyusyu: "九州", tohoku: "東北", touhoku: "東北", shikoku: "四国", chugoku: "中国地方", chuugoku: "中国地方",
  oosaka: "大阪", ohsaka: "大阪", toukyou: "東京", tokyou: "東京", hokaido: "北海道", hokkaidou: "北海道", hyougo: "兵庫", kyouto: "京都", gifuken: "岐阜", sizuoka: "静岡", aichiken: "愛知", ibaraki: "茨城", ibaragi: "茨城", hirosima: "広島", hukuoka: "福岡", ooita: "大分", kouchi: "高知",
  sapporo: "札幌", sapporoshi: "札幌", sendai: "仙台", yokohama: "横浜", kawasaki: "川崎", hamamatsu: "浜松", nagoya: "名古屋", sakai: "堺市", kobe: "神戸", himeji: "姫路", isesaki: "伊勢崎", kiryu: "桐生", maebashi: "前橋", takasaki: "高崎" };
var LOC_PREFS_ = Object.keys(PREF_ROMAJI_).map(function (k) { return PREF_ROMAJI_[k]; });
function locPrefs_(s) {
  s = String(s || "").replace(/※.*$/gm, "");
  var main = s.replace(/[（(][^（）()]*[）)]/g, " "); // 括弧の外に地名があれば、括弧の中(支社名・施設名など)は見ない
  if (main !== s) { var m = locPrefs_(main); if (m.length) return m; }
  s = s.replace(/[A-Za-z]+/g, function (w) { w = w.toLowerCase(); return LOC_ROMAJI_[w] || PREF_ROMAJI_[w] || PREF_ROMAJI_[w.replace(/(ken|fu)$/, "")] || w; })
    .replace(/東京都/g, "東京").replace(/北九州/g, "福岡");
  var out = {};
  Object.keys(LOC_AREAS_).forEach(function (a) { if (s.indexOf(a) >= 0) { LOC_AREAS_[a].forEach(function (p) { out[p] = 1; }); s = s.split(a).join(" "); } });
  Object.keys(LOC_CITIES_).forEach(function (c) { if (s.indexOf(c) >= 0) out[LOC_CITIES_[c]] = 1; });
  LOC_PREFS_.forEach(function (p) { if (s.indexOf(p) >= 0) out[p] = 1; });
  if (/selain|以外/i.test(s)) return LOC_PREFS_.filter(function (p) { return !out[p]; }); // 「○○以外」
  return Object.keys(out);
}
// 希望勤務地と求人の勤務地の照合: "ok"(同じ都道府県を含む) / "ng"(ずれている) / "na"(地名を読み取れない)
function locState_(desired, location) {
  if (/どこでも|全国|日本中|(di\s*)?mana\s*saja|seluruh\s*jepang|ở\s*đâu\s*cũng|toàn\s*quốc/i.test(desired)) return "ok";
  var d = locPrefs_(desired), l = locPrefs_(location);
  if (d.length && l.length) return d.some(function (p) { return l.indexOf(p) >= 0; }) ? "ok" : "ng";
  var ct = locTokens_(desired), jt = locTokens_(location); // 都道府県がわからない市区町村は、名前どうしで照合
  return ct.some(function (a) { return jt.some(function (b) { return a.indexOf(b) >= 0 || b.indexOf(a) >= 0; }); }) ? "ok" : "na";
}
// 勤務地が希望とずれているとき、マッチ率に掛ける割合
var LOC_NG_RATE_ = 0.5;
// 在留資格: 技能実習の人は、特定技能1号の求人にも応募できる(特定技能への切替が前提)
function visaFromTrainee_(visa, visas) { return visa === "技能実習" && visas.indexOf("技能実習") < 0 && visas.indexOf("特定技能1号") >= 0; }
// 分野の判定(アプリのjobField/candFieldsと同一ロジック)
var FIELD_JOB_TYPES_ = { "介護": ["介護", "介護（介護福祉士）", "介護職員（施設）", "訪問介護", "デイサービス", "看護助手"], "飲食料品製造": ["飲食料品製造"], "工業製品製造": ["工業製品製造"], "自動車整備": ["自動車整備"], "外食": ["外食業"], "ドライバー": ["自動車運送業（ドライバー）"], "農業": ["農業"], "漁業": ["漁業"], "建設": ["建設"], "ビルクリーニング": ["ビルクリーニング"], "宿泊": ["宿泊"], "造船・舶用工業": ["造船・舶用工業"], "航空": ["航空"], "鉄道": ["鉄道"], "林業": ["林業"], "木材産業": ["木材産業"], "技人国": ["技人国・通訳・事務"] };
var FIELD_WORDS_ = [
  ["介護", /介護|kaigo/i], ["飲食料品製造", /飲食料?品|食品|水産加工|inshoku|pengolahan makanan/i], ["工業製品製造", /工業製品|kougyou|manufaktur/i],
  ["自動車整備", /自動車整備|seibi/i], ["外食", /外食|gaishoku/i], ["ドライバー", /ドライバー|運送|driver/i], ["農業", /農業|pertanian|nougyo/i],
  ["漁業", /漁業|perikanan|gyogyo/i], ["建設", /建設|kensetsu|konstruksi/i], ["ビルクリーニング", /ビルクリーニング|cleaning/i], ["宿泊", /宿泊|perhotelan/i],
  ["造船・舶用工業", /造船|舶用/], ["航空", /航空/], ["鉄道", /鉄道/], ["林業", /林業/], ["木材産業", /木材/], ["技人国", /技人国|技術・人文|gijinkoku/i]
];
function jobField_(j) {
  return Object.keys(FIELD_JOB_TYPES_).filter(function (f) { return FIELD_JOB_TYPES_[f].indexOf(j.jobType) >= 0; })[0] || "";
}
function textFields_(s) {
  return FIELD_WORDS_.filter(function (w) { return w[1].test(s || ""); }).map(function (w) { return w[0]; });
}
function candFields_(c) {
  if (c.fields && c.fields.length) return c.fields;
  var m = (c.memo || "").match(/^就職希望分野:(.*)$/m);
  var d = m ? textFields_(m[1]) : [];
  if (d.length) return d;
  var out = [];
  (c.quals || []).forEach(function (q) { if (QUAL_FIELD_[q]) push_(out, QUAL_FIELD_[q]); });
  return out;
}
function hasQual_(quals, req) {
  return (QUAL_LADDER_[req] || [req]).some(function (q) { return quals.indexOf(q) >= 0; });
}

// アプリのevalMatchと同一: 判定できた項目のみでスコア算出。determined=判定できた項目数
function matchScore_(c, j) {
  c = Object.assign({}, c, { quals: normQuals_(c.quals) });     // 以前の資格名を今の名前に読み替え
  j = Object.assign({}, j, { reqQuals: normQuals_(j.reqQuals) });
  var passed = 0, failed = 0;
  function judge(ok) { if (ok) passed++; else failed++; }
  var visaOK = !(j.visas && j.visas.length) || j.visas.indexOf(c.visa) >= 0 || visaFromTrainee_(c.visa, j.visas); judge(visaOK);
  var jpOK = !j.jpLevel || (JPLV_[c.jpLevel || ""] || 0) >= (JPLV_[j.jpLevel] || 0); judge(jpOK);
  var jf = jobField_(j), cf = candFields_(c), fieldNG = false;
  if (jf && cf.length) { fieldNG = cf.indexOf(jf) < 0; judge(!fieldNG); }
  var req = j.reqQuals || [];
  judge(req.every(function (q) { return hasQual_(c.quals || [], q); }));
  var loc = j.location && c.desiredLoc ? locState_(c.desiredLoc, j.location) : "na";
  if (loc !== "na") judge(loc === "ok");
  if (c.desiredSalary && (j.salaryMax || j.salaryMin)) { judge((j.salaryMax || j.salaryMin) >= c.desiredSalary); }
  if (j.night !== "") judge(!(j.night === "必須" && c.night === "不可"));
  var denom = passed + failed;
  return { score: denom ? Math.round(passed / denom * 100 * (loc === "ng" ? LOC_NG_RATE_ : 1)) : 0, hardNG: (!visaOK || !jpOK || fieldNG), determined: denom };
}

function notifyHighMatches_(cand) {
  try {
    var token = getSbToken_();
    var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/rest/v1/gm_jobs?select=data", {
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) { Logger.log("高マッチ通知: 求人取得失敗(" + res.getResponseCode() + ")"); return; }
    var jobs = JSON.parse(res.getContentText()).map(function (r) { return r.data; })
      .filter(isOpenJob_);
    var hits = jobs.map(function (j) { return { j: j, m: matchScore_(cand, j) }; })
      .filter(function (x) { return !x.m.hardNG && x.m.score >= 80 && x.m.determined >= 5; }) // 未入力だらけの高スコアでは通知しない
      .sort(function (a, b) { return b.m.score - a.m.score; });
    if (!hits.length) return;
    var lines = hits.slice(0, 5).map(function (x) {
      return "・" + (x.j.jobCode ? x.j.jobCode + " " : "") + x.j.title + "（" + x.j.company + (x.j.location ? " / " + x.j.location : "") + "）" + x.m.score + "% 担当: " + salesOf_(x.j);
    });
    var msg = "[info][title]🎯 マッチ率80%以上の人材が登録されました[/title]" +
      "人材: " + cand.name + (cand.nationality ? "（" + cand.nationality + "）" : "") +
      (cand.visa ? " / " + cand.visa : "") + "\n" +
      "適合求人 " + hits.length + "件:\n" + lines.join("\n") +
      (hits.length > 5 ? "\n…ほか" + (hits.length - 5) + "件" : "") +
      "\n\n求人のお問い合わせは、それぞれの担当へお願いします。" +
      "\n\nこの人材のページ: https://seijj08.github.io/jinzai-matching/?cand=" + encodeURIComponent(cand.id) + "\n[/info]";
    sendChatwork_(msg);
    Logger.log("🎯 高マッチ通知を送信(" + hits.length + "件)");
  } catch (e) { Logger.log("高マッチ通知エラー(登録処理は成立): " + e); }
}

// =====================================================================
// バックフィル: 2026/10/15以降のフォーム回答のうち、未登録分だけを再取込
// 使い方: ① backfillSince20261015_preview() を実行 → ログで追加予定を確認
//         ② 問題なければ backfillSince20261015_run() を実行
// べき等: 既存人材と同名(前後空白・大小文字無視)の回答はスキップするため、
//         何度実行しても重複登録されません。
// =====================================================================
var BACKFILL_SINCE = "2026-10-15T00:00:00+09:00";

function backfillSince20261015_preview() { backfill_(false); }
function backfillSince20261015_run() { backfill_(true); }

function backfill_(doInsert) {
  var since = new Date(BACKFILL_SINCE);
  var token = getSbToken_(); // 認証確認を兼ねる

  // 既存人材の氏名(正規化)一覧
  var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + "/rest/v1/gm_cands?select=data", {
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error("既存人材の取得失敗(" + res.getResponseCode() + "): " + res.getContentText());
  var existing = {};
  JSON.parse(res.getContentText()).forEach(function (r) {
    var n = normName_(r.data && r.data.name);
    if (n) existing[n] = true;
  });

  // 3言語フォームの回答を走査
  var formIds = [CONFIG.FORM_ID_INDONESIA, prop_("FORM_MY"), prop_("FORM_VI")].filter(Boolean);
  var added = 0, skipped = 0, failed = 0;
  formIds.forEach(function (fid) {
    var form;
    try { form = FormApp.openById(fid); } catch (e) { Logger.log("⚠️ フォームを開けません: " + fid); return; }
    form.getResponses().forEach(function (resp) {
      if (resp.getTimestamp() < since) return;
      var a = {};
      resp.getItemResponses().forEach(function (ir) {
        var k = detectKey_(ir.getItem().getTitle());
        if (k) a[k] = ir.getResponse();
      });
      var cand = buildCandidate_(a, form.getTitle(), resp.getTimestamp().toISOString());
      var key = normName_(cand.name);
      if (!key || key === "(氏名未入力)" || existing[key]) {
        skipped++;
        Logger.log("スキップ(登録済み/氏名なし): " + cand.name + " ／ " + fmtDateJp_(resp.getTimestamp().toISOString()));
        return;
      }
      existing[key] = true; // 同一実行内の重複防止
      if (doInsert) {
        try {
          insertToSupabase_(cand);
          added++;
          Logger.log("✅ 追加: " + cand.name + "（" + (cand.nationality || "?") + " ／ 回答日 " + fmtDateJp_(cand.createdAt) + "）");
        } catch (e) {
          failed++;
          Logger.log("❌ 追加失敗: " + cand.name + " → " + e);
        }
      } else {
        added++;
        Logger.log("追加予定: " + cand.name + "（" + (cand.nationality || "?") + " ／ 回答日 " + fmtDateJp_(cand.createdAt) + "）");
      }
    });
  });
  Logger.log("========================================");
  if (doInsert) {
    Logger.log("🎉 バックフィル完了: 追加 " + added + "件 ／ スキップ " + skipped + "件" + (failed ? " ／ 失敗 " + failed + "件(ログ参照)" : ""));
    Logger.log("アプリの人材プールをリロードして件数を確認してください。");
  } else {
    Logger.log("📋 プレビュー(まだ登録していません): 追加予定 " + added + "件 ／ スキップ " + skipped + "件");
    Logger.log("内容が正しければ backfillSince20261015_run() を実行してください。");
  }
  // ※バックフィルでは高マッチ通知(Chatwork)は送りません(大量通知防止)
}

function normName_(v) {
  return String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// 求人票AI解析(Claude)の動作確認。スクリプトプロパティ ANTHROPIC_API_KEY を登録してから実行
function testClaude() {
  var r = parseJobWithAI_({ kind: "job", text: "求人名: 介護職員募集\n施設名: テストケアホーム大阪\n勤務地: 大阪市住吉区\n月給: 230,000円〜260,000円\n必要資格: 初任者研修(介護福祉士優遇)\n夜勤: あり(月4回程度・相談可)\n受入: 特定技能1号\n日本語: N4以上\n募集人数: 2名\n寮: 会社借上げ寮あり(家賃2万円)" });
  Logger.log(r.ok ? "✅ Claude解析OK: " + JSON.stringify(r.data) : "❌ " + r.error);
}
