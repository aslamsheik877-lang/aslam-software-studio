// AtlasHire helper chat: instant FAQ answers in 8 languages, AI fallback and
// WhatsApp handoff to the admin. Zero dependencies (plain fetch to free APIs).

const LANGS = ['en', 'ar', 'hi', 'ur', 'es', 'fr', 'zh', 'ja'];
const DEFAULT_OWNER_WHATSAPP = '919880991294';

export function ownerWhatsApp() {
  const digits = String(process.env.OWNER_WHATSAPP || DEFAULT_OWNER_WHATSAPP).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

export function normalizeWhatsApp(value) {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return '';
  return `+${digits}`;
}

function pick(row, lang) {
  const index = LANGS.indexOf(lang);
  return (index >= 0 && row[index]) || row[0];
}

const HANDOFF_REPLY = [
  'I am sending this to the admin now. Tap the WhatsApp button below and the admin will reply to you directly.',
  'سأرسل هذا إلى المشرف الآن. اضغط زر واتساب بالأسفل وسيرد عليك المشرف مباشرة.',
  'मैं इसे अभी एडमिन को भेज रहा हूँ। नीचे WhatsApp बटन दबाएँ, एडमिन आपसे सीधे वहीं जवाब देगा।',
  'میں اسے ابھی ایڈمن کو بھیج رہا ہوں۔ نیچے WhatsApp بٹن دبائیں، ایڈمن آپ سے سیدھا وہیں جواب دے گا۔',
  'Lo estoy enviando al administrador ahora. Toca el botón de WhatsApp de abajo y el administrador te responderá directamente.',
  "Je l'envoie à l'admin maintenant. Touchez le bouton WhatsApp ci-dessous et l'admin vous répondra directement.",
  '我现在把它发给管理员。请点下面的 WhatsApp 按钮，管理员会直接回复你。',
  '今すぐ管理者に送ります。下の WhatsApp ボタンを押すと、管理者から直接返信が届きます。',
];

const INTENTS = [
  {
    id: 'complaint',
    handoff: true,
    keywords: [
      'complaint', 'problem', 'issue', 'error', 'not working', 'does not work', 'doesnt work', "doesn't work",
      'refund', 'worst', 'broken', 'stuck', 'failed', 'not able', 'unable to', 'charged', 'money deducted',
      'cheated', 'shikayat', 'pareshan', 'pareshani', 'kharab', 'dikkat', 'galat', 'nahi ho', 'nahi chal',
      'paisa kat', 'dhoka', 'مشكلة', 'شكوى', 'لا يعمل', 'خطأ',
    ],
    reply: [
      'I am sorry for the trouble. Tap the WhatsApp button below and the admin will help you directly.',
      'آسف على الإزعاج. اضغط زر واتساب بالأسفل وسيساعدك المشرف مباشرة.',
      'परेशानी के लिए माफ़ी। नीचे WhatsApp बटन दबाएँ, एडमिन आपकी सीधे मदद करेगा।',
      'پریشانی کے لیے معافی۔ نیچے WhatsApp بٹن دبائیں، ایڈمن آپ کی سیدھی مدد کرے گا۔',
      'Lamento la molestia. Toca el botón de WhatsApp de abajo y el administrador te ayudará directamente.',
      'Désolé pour ce désagrément. Touchez le bouton WhatsApp ci-dessous et l\'admin vous aidera directement.',
      '很抱歉带来不便。请点下面的 WhatsApp 按钮，管理员会直接帮你。',
      'ご不便をおかけしてすみません。下の WhatsApp ボタンを押すと、管理者が直接対応します。',
    ],
  },
  {
    id: 'human',
    handoff: true,
    keywords: [
      'whatsapp', 'human', 'agent', 'admin', 'owner', 'contact', 'support team', 'real person', 'call me',
      'talk to', 'speak to', 'baat karni', 'baat karna', 'baat karo', 'insan', 'aadmi', 'rabta',
      'واتساب', 'مشرف', 'تواصل', 'انسان', '担当者', '客服',
    ],
    reply: [HANDOFF_REPLY[0]],
  },
  {
    id: 'privacy',
    keywords: [
      'safe', 'safety', 'secure', 'security', 'privacy', 'data', 'fake', 'sample', 'sample job', 'real job',
      'iqama', 'passport', 'iban', 'bank', 'private', 'seguro', 'privacidad', 'sûr', 'confidentialité',
      '安全', '隐私', 'プライバシー', 'آمن', 'خصوصية', 'بيانات',
    ],
    reply: [
      'Your data is safe. We never ask for iqama, passport, IBAN or salary documents. Jobs added from Jobicy, Himalayas, Remote OK, Remotive or Jooble show that board as the source. Only employers you apply to see your email.',
      'بياناتك آمنة. لا نطلب أبداً الإقامة أو الجواز أو الآيبان أو مستندات الراتب. الوظائف المضافة من Jobicy أو Himalayas أو Remote OK أو Remotive أو Jooble تذكر تلك المنصة كمصدر. أصحاب العمل الذين تتقدم إليهم فقط يرون بريدك.',
      'आपका डेटा सुरक्षित है। हम इकामा, पासपोर्ट, IBAN या सैलरी डॉक्युमेंट नहीं माँगते। Jobicy, Himalayas, Remote OK, Remotive या Jooble से जुड़ी नौकरियों पर वही स्रोत लिखा होता है। आपका ईमेल सिर्फ़ वही एम्प्लॉयर देखता है जिसको आप आवेदन देते हैं।',
      'آپ کا ڈیٹا محفوظ ہے۔ ہم اقاقہ، پاسپورٹ، IBAN یا تنخواہ کے کاغذات نہیں مانگتے۔ Jobicy، Himalayas، Remote OK، Remotive یا Jooble سے شامل نوکریوں پر وہی ماخذ لکھا ہوتا ہے۔ آپ کی ای میل صرف وہی آجر دیکھتا ہے جسے آپ درخواست دیتے ہیں۔',
      'Tus datos están seguros. Nunca pedimos iqama, pasaporte, IBAN ni documentos de salario. Los empleos añadidos desde Jobicy, Himalayas, Remote OK, Remotive o Jooble indican esa fuente. Solo la empresa a la que postulas ve tu correo.',
      'Vos données sont protégées. Nous ne demandons jamais l\'iqama, le passeport, l\'IBAN ni des justificatifs de salaire. Les offres ajoutées depuis Jobicy, Himalayas, Remote OK, Remotive ou Jooble indiquent cette source. Seule l\'entreprise à laquelle vous postulez voit votre e-mail.',
      '你的数据是安全的。我们从不索取居留证、护照、IBAN 或工资单。从 Jobicy、Himalayas、Remote OK、Remotive 或 Jooble 添加的职位会标注对应来源。只有你申请的雇主能看到你的邮箱。',
      'あなたのデータは安全です。イカマ、パスポート、IBAN、給与明細は求めません。Jobicy、Himalayas、Remote OK、Remotive、Joobleから追加した求人にはその情報源が表示されます。メールが見えるのは応募先の企業だけです。',
    ],
  },
  {
    id: 'pricing',
    keywords: [
      'price', 'prices', 'pricing', 'cost', 'costs', 'plan', 'plans', 'premium', 'upgrade', 'pay', 'payment',
      'subscribe', 'subscription', 'kitna', 'kitne', 'paisa', 'fees', 'fee', 'rate', 'dollar', 'usd', 'card',
      'precio', 'precios', 'cuesta', 'tarif', 'prix', 'combien', 'coût', '价格', '价钱', '多少钱', '费用',
      '料金', '値段', 'いくら', 'سعر', 'أسعار', 'السعر', 'تكلفة', 'كم', 'خطة', 'ترقية',
    ],
    reply: [
      'Every new account gets 30 days of Launch Pass free: unlimited jobs, applications and talent search. No card and no auto-charge. After that, Explorer is free (limited). Premium: Seeker $9/month or $79/year; Hiring Pro $39/month or $299/year. Payment is by admin approval from the Plans page.',
      'كل حساب جديد يحصل على 30 يوماً مجانية (Launch Pass): وظائف وطلبات وبحث مواهب بلا حدود. بدون بطاقة وبدون خصم تلقائي. بعده Explorer مجاني بحدود. Premium: باحث $9/شهر أو $79/سنة؛ صاحب عمل $39/شهر أو $299/سنة. الدفع بموافقة المشرف من صفحة الخطط.',
      'हर नया अकाउंट 30 दिन Launch Pass मुफ़्त पाता है: अनलिमिटेड नौकरियाँ, आवेदन और टैलेंट सर्च। कोई कार्ड नहीं, कोई ऑटो-चार्ज नहीं। इसके बाद Explorer मुफ़्त (सीमित) है। Premium: Seeker $9/महीना या $79/साल; Hiring Pro $39/महीना या $299/साल। पेमेंट Plans पेज से एडमिन की मंज़ूरी पर होता है।',
      'ہر نیا اکاؤنٹ 30 دن Launch Pass مفت پاتا ہے: بلا حد نوکریاں، درخواستیں اور ٹیلنٹ سرچ۔ کوئی کارڈ نہیں، کوئی آٹو چارج نہیں۔ اس کے بعد Explorer مفت (محدود) ہے۔ Premium: Seeker $9/ماہ یا $79/سال؛ Hiring Pro $39/ماہ یا $299/سال۔ ادائیگی Plans صفحے سے ایڈمن کی منظوری پر ہوتی ہے۔',
      'Cada cuenta nueva recibe 30 días de Launch Pass gratis: empleos, postulaciones y búsqueda de talento sin límite. Sin tarjeta y sin cobro automático. Después, Explorer es gratis (limitado). Premium: Seeker $9/mes o $79/año; Hiring Pro $39/mes o $299/año. El pago se aprueba por el administrador desde Planes.',
      "Chaque nouveau compte reçoit 30 jours de Launch Pass gratuits : offres, candidatures et recherche de talents illimitées. Sans carte et sans prélèvement automatique. Ensuite, Explorer est gratuit (limité). Premium : Seeker 9 $/mois ou 79 $/an ; Hiring Pro 39 $/mois ou 299 $/an. Le paiement est validé par l'admin depuis la page Offres.",
      '每个新账户都有 30 天免费 Launch Pass：职位、申请和人才搜索不限量。不用绑卡，不会自动扣费。之后 Explorer 免费（有限制）。Premium：求职者 $9/月或 $79/年；招聘方 $39/月或 $299/年。付款在 Plans 页面由管理员审核开通。',
      '新規アカウントは30日間の Launch Pass が無料です。求人・応募・人材検索が無制限。カード不要、自動課金なし。その後は Explorer が無料（制限あり）。Premium は Seeker が月9ドル/年79ドル、Hiring Pro が月39ドル/年299ドル。支払いは Plans ページから管理者の承認で有効になります。',
    ],
  },
  {
    id: 'trial',
    keywords: [
      'trial', 'free', 'launch pass', 'free month', 'free trial', '30 day', '30 days', 'muft', 'free me',
      'free hai', 'prueba', 'gratis', 'essai', 'gratuit', '试用', '免费', '無料', 'تجربة', 'مجاني', 'مجانا',
    ],
    reply: [
      'Yes. Every new account gets 30 free days of Launch Pass with unlimited jobs, applications, job posts and talent search. No card needed and no auto-charge. You choose a paid plan only if you want to continue after 30 days.',
      'نعم. كل حساب جديد يحصل على 30 يوماً مجانية من Launch Pass مع وظائف وطلبات ووظائف منشورة وبحث مواهب بلا حدود. لا حاجة لبطاقة ولا خصم تلقائي. تختار خطة مدفوعة فقط إذا أردت الاستمرار بعد 30 يوماً.',
      'हाँ। हर नया अकाउंट 30 दिन का मुफ़्त Launch Pass पाता है: अनलिमिटेड नौकरियाँ, आवेदन, जॉब पोस्ट और टैलेंट सर्च। कार्ड नहीं चाहिए और कोई ऑटो-चार्ज नहीं। 30 दिन बाद जारी रखना हो तभी पेड प्लान चुनें।',
      'ہاں۔ ہر نیا اکاؤنٹ 30 دن کا مفت Launch Pass پاتا ہے: بلا حد نوکریاں، درخواستیں، جاب پوسٹ اور ٹیلنٹ سرچ۔ کارڈ نہیں چاہیے اور کوئی آٹو چارج نہیں۔ 30 دن بعد جاری رکھنا ہو تو ہی پیڈ پلان چنیں۔',
      'Sí. Cada cuenta nueva recibe 30 días gratis de Launch Pass con empleos, postulaciones, ofertas publicadas y búsqueda de talento sin límite. No necesitas tarjeta y no hay cobro automático. Solo eliges un plan de pago si quieres seguir después de 30 días.',
      "Oui. Chaque nouveau compte reçoit 30 jours gratuits de Launch Pass avec offres, candidatures, publications et recherche de talents illimitées. Aucune carte requise et aucun prélèvement automatique. Vous choisissez une offre payante seulement si vous voulez continuer après 30 jours.",
      '是的。每个新账户都有 30 天免费 Launch Pass，职位、申请、发布职位和人才搜索不限量。不用绑卡，不会自动扣费。30 天后想继续，再选付费方案即可。',
      'はい。新規アカウントは30日間の無料 Launch Pass です。求人・応募・求人掲載・人材検索が無制限。カード不要で自動課金もありません。30日後も続けたい場合だけ有料プランを選びます。',
    ],
  },
  {
    id: 'seeker',
    keywords: [
      'apply', 'application', 'applications', 'job seeker', 'seeker', 'resume', 'cv', 'profile', 'match',
      'find job', 'find a job', 'find jobs', 'job search', 'search job', 'job vacancy', 'vacancies', 'naukri kaise',
      'saved', 'save job', 'naukri', 'nokri', 'interview', 'offer', 'postular', 'candidat', 'emploi',
      '求职', '応募', 'وظيفة', 'تقديم', 'باحث', 'नौकरी', 'आवेदन',
    ],
    reply: [
      'For job seekers: create a free account, add your skills and desired role in Profile, then open Find jobs and tap Apply. You can save jobs with the bookmark icon and track every application under Applications. Your match score shows how well a job fits you.',
      'للباحثين عن عمل: أنشئ حساباً مجانياً، أضف مهاراتك والوظيفة المطلوبة في الملف الشخصي، ثم افتح "Find jobs" واضغط Apply. احفظ الوظائف بأيقونة الحفظ وتابع كل طلب تحت Applications. درجة المطابقة تُظهر مدى مناسبة الوظيفة لك.',
      'नौकरी खोजने वालों के लिए: मुफ़्त अकाउंट बनाएँ, Profile में अपनी स्किल और चाही हुई रोल डालें, फिर Find jobs खोलकर Apply दबाएँ। बुकमार्क आइकन से नौकरी सेव करें और हर आवेदन Applications में देखें। Match स्कोर बताता है कि नौकरी आपको कितनी फिट है।',
      'نوکری تلاش کرنے والوں کے لیے: مفت اکاؤنٹ بنائیں، Profile میں اپنی اسکلز اور مطلوبہ رول ڈالیں، پھر Find jobs کھول کر Apply دبائیں۔ بک مارک آئیکن سے نوکری محفوظ کریں اور ہر درخواست Applications میں دیکھیں۔ Match اسکور بتاتا ہے کہ نوکری آپ کو کتنی فٹ ہے۔',
      'Para buscar empleo: crea una cuenta gratis, agrega tus habilidades y el puesto que quieres en Perfil, luego abre Buscar empleos y toca Postularme. Guarda empleos con el marcador y sigue cada postulación en Postulaciones. El puntaje de coincidencia muestra qué tan bien encaja el empleo.',
      "Pour les candidats : créez un compte gratuit, ajoutez vos compétences et le poste souhaité dans Profil, puis ouvrez Trouver un emploi et touchez Postuler. Enregistrez des offres avec le marqueur et suivez chaque candidature dans Candidatures. Le score de correspondance montre si l'offre vous convient.",
      '求职者：免费注册，在 Profile 填写技能和想要的职位，然后打开 Find jobs 点 Apply。用书签图标收藏职位，在 Applications 查看每次申请。匹配分数显示职位和你的合适程度。',
      '求職者の方：無料アカウントを作り、Profile にスキルと希望職種を入れて、Find jobs から Apply を押します。ブックマークで求人を保存し、Applications で応募を確認できます。マッチスコアで相性がわかります。',
    ],
  },
  {
    id: 'employer',
    keywords: [
      'employer', 'recruiter', 'post a job', 'post job', 'posting', 'hire', 'hiring', 'talent', 'candidate',
      'candidates', 'company', 'job post', 'vacancy', 'publier', 'recruter', '招聘', '发布职位', '企業',
      '求人掲載', 'صاحب عمل', 'توظيف', 'مرشح', 'नियोक्ता', 'रिक्रूटर',
    ],
    reply: [
      'For employers and recruiters: create an account, tap Post a job to publish a role, and open Talent to search candidates by skill or country. Each job shows its applicants, and you can update their status (reviewing, shortlisted, interview, offer).',
      'لأصحاب العمل والمستقطبين: أنشئ حساباً، اضغط Post a job لنشر وظيفة، وافتح Talent للبحث عن المرشحين حسب المهارة أو البلد. كل وظيفة تعرض المتقدمين، ويمكنك تحديث حالتهم (قيد المراجعة، قائمة مختصرة، مقابلة، عرض).',
      'एम्प्लॉयर और रिक्रूटर के लिए: अकाउंट बनाएँ, Post a job से नौकरी पोस्ट करें, और Talent खोलकर स्किल या देश से कैंडिडेट खोजें। हर नौकरी में आवेदक दिखते हैं और आप उनका स्टेटस बदल सकते हैं (reviewing, shortlisted, interview, offer)।',
      'آجر اور ریکروٹر کے لیے: اکاؤنٹ بنائیں، Post a job سے نوکری پوسٹ کریں، اور Talent کھول کر اسکل یا ملک سے امیدوار تلاش کریں۔ ہر نوکری میں درخواست دہندہ نظر آتے ہیں اور آپ ان کا اسٹیٹس بدل سکتے ہیں۔',
      'Para empresas y reclutadores: crea una cuenta, toca Publicar empleo para publicar una vacante y abre Talento para buscar candidatos por habilidad o país. Cada empleo muestra sus postulantes y puedes cambiar su estado (en revisión, preseleccionado, entrevista, oferta).',
      "Pour les entreprises et recruteurs : créez un compte, touchez Publier une offre pour publier un poste, et ouvrez Talents pour chercher des candidats par compétence ou pays. Chaque offre montre ses candidats et vous pouvez changer leur statut (en revue, présélectionné, entretien, offre).",
      '雇主和招聘人员：注册后点 Post a job 发布职位，打开 Talent 按技能或国家搜索候选人。每个职位会显示申请人，你可以更新状态（审核中、入围、面试、录用）。',
      '企業・リクルーターの方：アカウントを作り、Post a job から求人を掲載し、Talent でスキルや国から候補者を探せます。各求人に応募者が表示され、ステータス（選考中、書類通過、面接、内定）を更新できます。',
    ],
  },
  {
    id: 'how',
    keywords: [
      'how', 'work', 'works', 'working', 'about', 'platform', 'atlas', 'atlashire', 'atlas hire', 'kaise', 'kaam karta',
      'kya hai', 'kya h', 'sistema', 'funciona', 'comment', 'fonctionne', '怎么', '如何', '仕組み', '使い方',
      'كيف', 'يعمل', 'ما هو',
    ],
    reply: [
      'AtlasHire is a global job platform for job seekers, employers and recruiters. Search jobs in 36 categories and 26 countries, in 8 languages. Apply in a few taps, or post a job and search talent. Every new account gets 30 days free — no card.',
      'AtlasHire منصة وظائف عالمية للباحثين وأصحاب العمل والمستقطبين. ابحث عن وظائف في 36 فئة و26 دولة وبـ 8 لغات. قدّم ببضع لمسات، أو انشر وظيفة وابحث عن مواهب. كل حساب جديد يحصل على 30 يوماً مجاناً — بدون بطاقة.',
      'AtlasHire एक ग्लोबल जॉब प्लेटफ़ॉर्म है: नौकरी खोजने वाले, एम्प्लॉयर और रिक्रूटर के लिए। 36 कैटेगरी और 26 देशों में 8 भाषाओं में नौकरियाँ खोजें। कुछ टैप में आवेदन करें, या नौकरी पोस्ट करें और टैलेंट खोजें। हर नया अकाउंट 30 दिन मुफ़्त — कार्ड नहीं।',
      'AtlasHire ایک گلوبل جاب پلیٹ فارم ہے: نوکری تلاش کرنے والوں، آجروں اور ریکروٹرز کے لیے۔ 36 کیٹیگریز اور 26 ملکوں میں 8 زبانوں میں نوکریاں تلاش کریں۔ چند ٹیپ میں درخواست دیں، یا نوکری پوسٹ کریں اور ٹیلنٹ تلاش کریں۔ ہر نیا اکاؤنٹ 30 دن مفت — کارڈ نہیں۔',
      'AtlasHire es una plataforma global de empleo para candidatos, empresas y reclutadores. Busca empleos en 36 categorías y 26 países, en 8 idiomas. Postúlate en pocos toques, o publica un empleo y busca talento. Cada cuenta nueva tiene 30 días gratis, sin tarjeta.',
      "AtlasHire est une plateforme mondiale d'emploi pour les candidats, les entreprises et les recruteurs. Cherchez des offres dans 36 catégories et 26 pays, en 8 langues. Postulez en quelques touches, ou publiez une offre et cherchez des talents. Chaque nouveau compte a 30 jours gratuits, sans carte.",
      'AtlasHire 是一个全球招聘平台，面向求职者、雇主和招聘人员。可在 36 个类别、26 个国家用 8 种语言搜索职位。几步就能申请，或发布职位并搜索人才。每个新账户都有 30 天免费，不用绑卡。',
      'AtlasHire は求職者・企業・リクルーター向けのグローバル求人プラットフォームです。36カテゴリ・26カ国・8言語で求人を検索。数タップで応募でき、求人掲載や人材検索もできます。新規アカウントは30日間無料、カード不要です。',
    ],
  },
  {
    id: 'greeting',
    keywords: [
      'hi', 'hello', 'hey', 'salam', 'assalam', 'assalamualaikum', 'namaste', 'hola', 'bonjour',
      'مرحبا', 'السلام', 'こんにちは', '你好',
    ],
    reply: [
      'Hello! Ask me anything about AtlasHire: plans, free trial, applying, posting a job or privacy. I reply at once.',
      'مرحباً! اسألني أي شيء عن AtlasHire: الخطط، التجربة المجانية، التقديم، نشر وظيفة أو الخصوصية. أرد فوراً.',
      'नमस्ते! AtlasHire के बारे में कुछ भी पूछें: प्लान, फ्री ट्रायल, आवेदन, नौकरी पोस्ट या प्राइवेसी। मैं तुरंत जवाब देता हूँ।',
      'سلام! AtlasHire کے بارے میں کچھ بھی پوچھیں: پلان، فری ٹرائل، درخواست، نوکری پوسٹ یا پرائیویسی۔ میں فوراً جواب دیتا ہوں۔',
      '¡Hola! Pregúntame lo que quieras sobre AtlasHire: planes, prueba gratis, postularte, publicar un empleo o privacidad. Respondo al instante.',
      "Bonjour ! Posez-moi vos questions sur AtlasHire : offres, essai gratuit, candidature, publication d'offre ou confidentialité. Je réponds tout de suite.",
      '你好！关于 AtlasHire 的任何问题都可以问我：方案、免费试用、申请、发布职位或隐私。我会马上回复。',
      'こんにちは！AtlasHire について何でも聞いてください：プラン、無料体験、応募、求人掲載、プライバシーなど。すぐに返信します。',
    ],
  },
];

const QUICK_INTENTS = {
  how: 'how',
  pricing: 'pricing',
  trial: 'trial',
  human: 'human',
  seeker: 'seeker',
  employer: 'employer',
  privacy: 'privacy',
};

function tokenize(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}+$]+/gu, ' ').trim();
}

function matchIntent(message) {
  const norm = tokenize(message);
  const words = new Set(norm.split(' ').filter(Boolean));
  let best = null;
  let bestScore = 0;
  for (const intent of INTENTS) {
    let score = 0;
    for (const keyword of intent.keywords) {
      const kw = keyword.toLowerCase();
      // Single words must match a full word ("hire" must not match "AtlasHire");
      // phrases match anywhere in the cleaned text.
      if (kw.includes(' ')) {
        if (norm.includes(kw)) score += 1;
      } else if (words.has(kw)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      best = intent;
      bestScore = score;
    }
  }
  return best;
}

function handoffResult(lang, summary, source) {
  return {
    reply: pick(HANDOFF_REPLY, lang),
    intent: 'handoff',
    handoff: true,
    summary: String(summary || '').trim().slice(0, 300),
    source,
  };
}

const FACTS = [
  'AtlasHire (tagline "Work without borders") is a global hiring web app for job seekers, employers and recruiters.',
  'It has 8 languages, 36 job categories and 26 countries plus "Global" regions. Jobs come from employers and recruiters who post on AtlasHire, plus real remote jobs added daily from Jobicy, Himalayas, Remote OK, Remotive and Jooble (source board credited, Apply opens the original listing on that board).',
  'Every new account gets the 30-day Launch Pass free: unlimited job results, applications, active jobs and talent profiles. No card and no auto-charge.',
  'After the Launch Pass the free Explorer plan gives 8 job results, 5 applications per 30 days, 1 active job and 3 talent profiles. Visitors see 6 jobs.',
  'Premium plans: Seeker $9/month or $79/year; Hiring Pro $39/month or $299/year.',
  'There is no online payment gateway yet. A signed-in user sends an "Upgrade request" from the Plans page. The admin checks it and approves or declines it, then contacts the user on WhatsApp/email.',
  'Support: signed-in users can send a support message from "Need help?" on the Profile page or footer. The admin reads it in the Admin panel and replies on WhatsApp.',
  'Safety: never ask for iqama, passport, IBAN, bank details or salary documents. The talent list hides emails; employers see an applicant email only after that person applies.',
  'We never promise a job or income. Check the original listing before you apply. Never pay anyone to get a job.',
].join('\n');

const SYSTEM_PROMPT = `You are the AtlasHire in-app helper. Reply to the user's question using ONLY these facts:
${FACTS}

Rules:
- Answer in the same language as the user's message. Keep the reply under 80 words. Use short, simple sentences.
- Be friendly and honest. Never invent features, prices, countries, partnerships or results.
- Never ask for iqama, passport, IBAN, bank details or salary documents.
- If the user has a complaint, a payment/account/technical problem you cannot solve, asks for a human, is angry, or you are not sure: reply with exactly one line "HANDOFF: <short English summary of the issue>" and nothing else.
- For normal questions, output only the reply text.`;

async function callGemini(apiKey, message, history, lang) {
  const model = (process.env.CHAT_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const prompt = historyText(history, message) + `\n(Reply language code: ${lang})`;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 320 },
      }),
      signal: AbortSignal.timeout(9000),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  return text || null;
}

async function callGroq(apiKey, message, history, lang) {
  const model = (process.env.CHAT_MODEL || process.env.GROQ_MODEL || 'qwen/qwen3.8-27b').trim();
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 320,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: historyText(history, message) + `\n(Reply language code: ${lang})` },
      ],
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const text = String(data.choices?.[0]?.message?.content || '').trim();
  return text || null;
}

function historyText(history, message) {
  const lines = history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text || '').slice(0, 300)}`);
  lines.push(`User: ${String(message).slice(0, 600)}`);
  return lines.join('\n');
}

async function aiAnswer(message, lang, history) {
  const gemini = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  const groq = (process.env.GROQ_API_KEY || '').trim();
  let text = null;
  if (gemini) {
    try { text = await callGemini(gemini, message, history, lang); } catch { text = null; }
  }
  if (!text && groq) {
    try { text = await callGroq(groq, message, history, lang); } catch { text = null; }
  }
  if (!text) return null;
  const handoff = text.match(/^\s*HANDOFF\s*[:\-]\s*([\s\S]+)$/i);
  if (handoff) return handoffResult(lang, handoff[1] || message, 'ai');
  return { reply: text.slice(0, 1200), intent: 'ai', handoff: false, summary: '', source: 'ai' };
}

export async function answerChat({ message, lang = 'en', history = [], hint = null }) {
  const safeLang = LANGS.includes(lang) ? lang : 'en';
  if (hint && QUICK_INTENTS[hint]) {
    const intent = INTENTS.find((i) => i.id === QUICK_INTENTS[hint]);
    if (intent) {
      if (intent.handoff) return handoffResult(safeLang, message, 'hint');
      return { reply: pick(intent.reply, safeLang), intent: intent.id, handoff: false, summary: '', source: 'faq' };
    }
  }

  const intent = matchIntent(message);
  if (intent) {
    if (intent.handoff) return handoffResult(safeLang, message, 'faq');
    return { reply: pick(intent.reply, safeLang), intent: intent.id, handoff: false, summary: '', source: 'faq' };
  }

  const ai = await aiAnswer(message, safeLang, Array.isArray(history) ? history : []);
  if (ai) return ai;

  // No AI key available or the call failed: send the question to the admin on WhatsApp.
  return handoffResult(safeLang, message, 'fallback');
}
