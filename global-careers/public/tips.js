// Daily career tip. Rows use the same language order as the i18n tables:
// [English, Arabic, Hindi, Urdu, Spanish, French, Chinese, Japanese].
// The tip is picked from the UTC date, so every visitor sees the same tip on a given day.

const LANGS = ['en', 'ar', 'hi', 'ur', 'es', 'fr', 'zh', 'ja'];

const LABEL = [
  'Career tip of the day',
  'نصيحة مهنية ليومك',
  'आज की करियर टिप',
  'آج کی کیریئر ٹپ',
  'Consejo de carrera del día',
  'Conseil carrière du jour',
  '今日职场小贴士',
  '今日のキャリアのヒント',
];

const TIPS = [
  [
    "Open your CV and add one number to your latest result. For example: 'handled 40 customer calls a day'.",
    'افتح سيرتك الذاتية وأضف رقماً واحداً إلى أحدث إنجاز لك. مثال: «أنجزت 40 مكالمة عميل يومياً».',
    "अपना CV खोलें और अपने नए काम के नतीजे में एक आँकड़ा जोड़ें। जैसे: 'रोज़ 40 ग्राहक कॉल संभालीं'।",
    "اپنا CV کھولیں اور اپنے تازہ کارنامے میں ایک عدد شامل کریں۔ مثلاً: 'روزانہ 40 کسٹمر کالز سنبھالیں'۔",
    'Abre tu CV y añade un número a tu último logro. Por ejemplo: «atendí 40 llamadas de clientes al día».',
    'Ouvrez votre CV et ajoutez un chiffre à votre dernière réussite. Par exemple : « traité 40 appels clients par jour ».',
    '打开简历，在最近的一项成果里加一个数字。例如：“每天处理 40 个客户来电”。',
    '履歴書を開き、最近の実績に数字を1つ足しましょう。例：「1日40件のお客様対応を担当」。',
  ],
  [
    'Tell three people today that you are looking for work. Many jobs still come from people you know.',
    'أخبر ثلاثة أشخاص اليوم أنك تبحث عن عمل. كثير من الوظائف تأتي من أشخاص تعرفهم.',
    'आज तीन लोगों को बताएँ कि आप काम ढूँढ रहे हैं। कई नौकरियाँ जानने वालों से ही मिलती हैं।',
    'آج تین لوگوں کو بتائیں کہ آپ کام تلاش کر رہے ہیں۔ کئی نوکریاں جاننے والوں سے ہی ملتی ہیں۔',
    'Cuéntale hoy a tres personas que buscas trabajo. Muchos empleos llegan por gente que conoces.',
    "Dites aujourd'hui à trois personnes que vous cherchez un emploi. Beaucoup d'offres viennent de personnes que vous connaissez.",
    '今天告诉三个人你正在找工作。很多工作机会来自身边认识的人。',
    '今日、知り合い3人に「仕事を探している」と伝えましょう。仕事は知り合いから来ることも多いです。',
  ],
  [
    'Read a job post twice before you apply. Reuse its words for the skills you really have.',
    'اقرأ إعلان الوظيفة مرتين قبل التقديم. استخدم كلماته نفسها للمهارات التي تجيدها فعلاً.',
    'आवेदन से पहले नौकरी का पोस्ट दो बार पढ़ें। जो स्किल आपको सच में आते हैं, उनके लिए पोस्ट के शब्द ही लिखें।',
    'درخواست سے پہلے نوکری کا اشتہار دو بار پڑھیں۔ جو مہارتیں واقعی آپ کو آتی ہیں، ان کے لیے اشتہار کے الفاظ ہی لکھیں۔',
    'Lee dos veces la oferta antes de postularte. Usa sus mismas palabras para las habilidades que de verdad tienes.',
    'Lisez deux fois l’offre avant de postuler. Reprenez ses mots pour les compétences que vous maîtrisez vraiment.',
    '申请前把职位描述读两遍。你真正会的技能，就用职位描述里的词来写。',
    '応募する前に求人を2回読みましょう。本当にできるスキルは、求人と同じ言葉で書きましょう。',
  ],
  [
    "Practise your answer to 'Tell me about yourself' in 60 seconds. Record it on your phone and listen once.",
    'تدرّب على إجابة «حدثني عن نفسك» في 60 ثانية. سجّلها بهاتفك واستمع إليها مرة واحدة.',
    "'अपने बारे में बताइए' का जवाब 60 सेकंड में देने की प्रैक्टिस करें। फ़ोन में रिकॉर्ड करें और एक बार सुनें।",
    "'اپنے بارے میں بتائیں' کا جواب 60 سیکنڈ میں دینے کی مشق کریں۔ فون میں ریکارڈ کریں اور ایک بار سنیں۔",
    'Practica tu respuesta a «Háblame de ti» en 60 segundos. Grábala con el teléfono y escúchala una vez.',
    'Entraînez-vous à répondre à « Parlez-moi de vous » en 60 secondes. Enregistrez-vous sur votre téléphone et écoutez une fois.',
    '用 60 秒练习回答“请介绍一下你自己”。用手机录下来，再听一遍。',
    '「自己紹介をお願いします」への答えを60秒で言う練習をしましょう。スマホで録音して一度聞いてみます。',
  ],
  [
    'Pick one skill from the jobs you want. Spend 20 minutes learning it today.',
    'اختر مهارة واحدة من الوظائف التي تريدها. خصّص 20 دقيقة لتعلمها اليوم.',
    'जो नौकरियाँ आप चाहते हैं, उनमें से एक स्किल चुनें। आज उसे सीखने में 20 मिनट लगाएँ।',
    'جو نوکریاں آپ چاہتے ہیں، ان میں سے ایک مہارت چنیں۔ آج اسے سیکھنے میں 20 منٹ لگائیں۔',
    'Elige una habilidad de los empleos que quieres. Dedica hoy 20 minutos a aprenderla.',
    "Choisissez une compétence parmi les emplois qui vous intéressent. Consacrez-y 20 minutes aujourd'hui.",
    '从你想要的工作里选一项技能。今天花 20 分钟学它。',
    '希望する仕事に必要なスキルを1つ選び、今日20分だけ学びましょう。',
  ],
  [
    'Follow up on one old application today. Keep it short and polite.',
    'تابع اليوم طلباً قديماً واحداً. اجعل الرسالة قصيرة ومهذبة.',
    'आज एक पुराने आवेदन का फ़ॉलो-अप करें। संदेश छोटा और शालीन रखें।',
    'آج ایک پرانی درخواست کا فالو اپ کریں۔ پیغام مختصر اور شائستہ رکھیں۔',
    'Haz seguimiento hoy a una postulación antigua. Que el mensaje sea corto y amable.',
    "Relancez aujourd'hui une ancienne candidature. Gardez le message court et poli.",
    '今天跟进一份之前的申请。消息要简短、有礼貌。',
    '今日、以前の応募を1件フォローアップしましょう。短く丁寧に。',
  ],
  [
    'Check your online profile. Make sure your name, job title and city are correct and clear.',
    'راجع ملفك الشخصي على الإنترنت. تأكد أن اسمك ومسمى وظيفتك ومدينتك صحيحة وواضحة.',
    'अपनी ऑनलाइन प्रोफ़ाइल जाँचें। देखें कि नाम, पद और शहर सही और साफ़ लिखे हैं।',
    'اپنی آن لائن پروفائل چیک کریں۔ دیکھیں کہ نام، عہدہ اور شہر درست اور واضح ہیں۔',
    'Revisa tu perfil en línea. Comprueba que tu nombre, puesto y ciudad estén correctos y claros.',
    'Vérifiez votre profil en ligne. Assurez-vous que votre nom, votre poste et votre ville sont corrects et clairs.',
    '检查你的线上资料。确认姓名、职位和城市正确、清楚。',
    'オンラインプロフィールを確認しましょう。名前、職種、都市が正しく分かりやすく書かれているか見ます。',
  ],
];

export function dailyTip(lang, now = new Date()) {
  const found = LANGS.indexOf(lang);
  const index = found === -1 ? 0 : found;
  const day = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000);
  const tip = TIPS[((day % TIPS.length) + TIPS.length) % TIPS.length];
  return {
    label: LABEL[index] ?? LABEL[0],
    text: tip[index] ?? tip[0],
    dateLabel: now.toLocaleDateString(LANGS[index], { day: 'numeric', month: 'long', year: 'numeric' }),
  };
}
