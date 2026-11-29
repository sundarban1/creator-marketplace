import { Compass, Handshake, MessageSquare, Music2, ShieldCheck, TrendingUp } from 'lucide-react';
import { ContentPageLayout } from './ContentPageLayout';
import { FeaturedCreators } from './FeaturedCreators';
import { ContentSection, BenefitGrid, ContentList } from '../components/ContentBlocks';
import { webPageSchema } from '../../../lib/seo/schema';
import { LandingLanguageProvider, useLandingLanguage } from '../context/LanguageContext';

// Icons are language-invariant, zipped by index with the translated
// title/desc pulled from COPY[lang] below.
const WHAT_BRANDS_GET_ICONS = [Compass, Handshake, MessageSquare, ShieldCheck];

// Category labels differ per language, so each language gets its own list —
// referenced directly inside COPY below to build the same joined strings
// the original single-language copy used.
const TIKTOK_CATEGORIES_EN = ['Entertainment', 'Music', 'Food & Beverage', 'Fashion', 'Beauty', 'Lifestyle', 'Gaming', 'Fitness & Health'];
const TIKTOK_CATEGORIES_NE = ['मनोरञ्जन', 'संगीत', 'खाना र पेय', 'फेसन', 'ब्युटी', 'लाइफस्टाइल', 'गेमिङ', 'फिटनेस र स्वास्थ्य'];

const COPY = {
  en: {
    seo: {
      title: 'Find TikTok Creators & Influencers in Nepal',
      description: 'Find TikTok creators and influencers in Nepal on Kolab. Discover Nepali TikTok creators for paid campaigns, product promotion and brand collaborations.',
    },
    breadcrumbName: 'TikTok Creators',
    eyebrow: 'TikTok Creators',
    heading: 'TikTok Creators in Nepal',
    intro: "Nepal's TikTok scene moves fast — trends, sounds, and formats turn over in days. Kolab connects brands with TikTok creators across the country who know how to make short-form content that actually gets watched, and gives creators a direct path from a scroll-stopping video to a paid brand deal.",
    faqs: [
      {
        question: 'How do I find TikTok creators in Nepal on Kolab?',
        answer: 'Browse creator profiles on Kolab and filter by platform (TikTok), category, and location anywhere in Nepal. Each profile shows the creator’s niche and connected platforms so you can find a fit before reaching out or posting a campaign.',
      },
      {
        question: 'Can I run a paid TikTok campaign through Kolab?',
        answer: 'Yes. Post a paid campaign with your budget, category, and deliverables, and TikTok creators who match can apply with a proposal. You can also post a free open event if you’re offering exposure or product instead of a fixed budget.',
      },
      {
        question: 'Are TikTok creators on Kolab verified?',
        answer: 'Creator accounts go through identity verification, including citizenship-document checks alongside email and phone verification, so businesses know they’re dealing with a real, verifiable creator before collaborating.',
      },
      {
        question: 'How does payment work for a TikTok campaign?',
        answer: 'Paid campaigns use escrow-protected payments — the budget you set is held securely and released to the creator once you approve the completed work, so neither side is left waiting or exposed.',
      },
      {
        question: 'What kind of TikTok content can creators make on Kolab?',
        answer: `Creators on Kolab list categories like ${TIKTOK_CATEGORIES_EN.slice(0, 5).join(', ')}, and more, so you can match a campaign to a creator whose usual content already fits your brand.`,
      },
      {
        question: 'Do TikTok creators need a minimum follower count to join?',
        answer: 'No strict minimum applies. Brands on Kolab evaluate creators by niche, content style, and audience fit for a specific campaign, which means smaller and growing TikTok accounts can still land paid work.',
      },
    ],
    related: [
      { label: 'For Content Creators', path: '/content-creators', description: 'Build your creator profile on Kolab.' },
      { label: 'Instagram Creators', path: '/instagram-creators', description: 'Browse Instagram creators in Nepal.' },
      { label: 'Creator Marketplace Nepal', path: '/creator-marketplace-nepal', description: "Kolab's full creator marketplace overview." },
      { label: 'For Brands', path: '/brands', description: 'Hire creators for your next campaign.' },
    ],
    cta: { heading: 'Connect with TikTok Creators in Nepal', sub: 'Download Kolab to browse profiles and post campaigns.' },
    sections: {
      whyMatters: {
        heading: 'Why TikTok matters for brands in Nepal',
        paragraphs: [
          "TikTok has become one of the fastest ways for a brand to reach a young, highly engaged audience in Nepal — not through polished ads, but through short, native-feeling videos: trend sounds, quick tutorials, comedic skits, and product moments that don't feel like product moments. That format rewards creators who post often and understand the platform's pacing, which is exactly the skill set that's hard to evaluate from outside and easy to misjudge by follower count alone.",
          "Kolab exists to close that gap between a brand that wants TikTok reach and a creator who already has it. Instead of cold-DMing accounts and guessing at rates, businesses can browse verified TikTok creator profiles by category, location, and niche, and post a campaign that creators discover and apply to directly.",
        ],
      },
      whatBrandsGet: {
        heading: 'What brands get from TikTok creators on Kolab',
        benefits: [
          { title: 'Discover by niche', desc: 'Filter TikTok creator profiles by category, location, and platform to find a fit for your campaign, not just a big number.' },
          { title: 'Post a campaign or event', desc: 'Set a budget and deliverables for a paid campaign, or offer a free open event in exchange for content and exposure.' },
          { title: 'Message directly', desc: 'Once a creator applies, coordinate the brief, timeline, and creative direction in-app — no scattered DMs.' },
          { title: 'Pay with escrow protection', desc: 'Campaign budgets are held in escrow and released once you approve the finished TikTok content.' },
        ],
      },
      categories: {
        heading: 'TikTok content categories on Kolab',
        paragraph: `TikTok creators on Kolab span categories including ${TIKTOK_CATEGORIES_EN.join(', ')}, and more — from a Kathmandu comedy creator doing trend-based skits to a Pokhara fitness creator posting quick workout clips to a food creator in Chitwan reviewing local eats in a 30-second clip. Whatever short-form niche your campaign needs, you can filter for creators already making that kind of content instead of briefing someone into a format they've never tried.`,
        note: "Because TikTok trends move quickly, campaigns that give creators room to adapt a brief to the current trend format tend to fit the platform better than a rigid, ad-style script.",
      },
      howToHire: {
        heading: 'How to hire a TikTok creator in Nepal',
        items: [
          'Create a business account on Kolab and post a paid campaign or a free open event.',
          'Set your category, platform (TikTok), budget or offer, and location targeting anywhere in Nepal.',
          'Browse creator profiles directly, or review the proposals TikTok creators submit to your campaign.',
          'Message shortlisted creators in-app to align on the brief, deliverables, and timeline.',
          'Approve the finished content and release payment through Kolab’s escrow-protected system.',
          'Leave a review once the collaboration wraps up, building a track record for future campaigns.',
        ],
      },
      trust: {
        heading: 'Built on trust, for a platform built on speed',
        paragraph: "TikTok collaborations often move fast, which is exactly where informal creator-brand deals tend to break down — vague briefs, no proof of identity, payment that shows up late or not at all. Kolab keeps that risk in check with identity-verified creator accounts, escrow-protected payments that only release on approval, and honest post-collaboration reviews, so a fast-moving TikTok deal doesn't have to be a risky one.",
      },
    },
  },
  ne: {
    seo: {
      title: 'Find TikTok Creators & Influencers in Nepal',
      description: 'Find TikTok creators and influencers in Nepal on Kolab. Discover Nepali TikTok creators for paid campaigns, product promotion and brand collaborations.',
    },
    breadcrumbName: 'TikTok क्रिएटरहरू',
    eyebrow: 'TikTok क्रिएटरहरू',
    heading: 'नेपालमा TikTok क्रिएटरहरू',
    intro: 'नेपालको TikTok संसार छिटो चल्छ — ट्रेन्ड, साउन्ड, र ढाँचाहरू दिनैपिच्छे बदलिन्छन्। Kolab ले छोटो-फर्म्याटको साँच्चै हेरिने सामग्री बनाउन जान्ने देशभरका TikTok क्रिएटरहरूलाई ब्रान्डहरूसँग जोड्छ, र क्रिएटरहरूलाई स्क्रोल रोक्ने भिडियोबाट तलबसहितको ब्रान्ड डिलसम्म पुग्ने सीधा बाटो दिन्छ।',
    faqs: [
      {
        question: 'Kolab मा नेपालका TikTok क्रिएटरहरू कसरी फेला पार्ने?',
        answer: 'Kolab मा क्रिएटर प्रोफाइलहरू ब्राउज गर्नुहोस् र प्लेटफर्म (TikTok), श्रेणी, र नेपालभरि कुनै पनि स्थान अनुसार फिल्टर गर्नुहोस्। प्रत्येक प्रोफाइलले क्रिएटरको निच र जोडिएका प्लेटफर्महरू देखाउँछ, त्यसैले तपाईंले सम्पर्क गर्नु वा क्याम्पेन पोस्ट गर्नुअघि नै उपयुक्तता जाँच्न सक्नुहुन्छ।',
      },
      {
        question: 'के म Kolab मार्फत तलबसहितको TikTok क्याम्पेन चलाउन सक्छु?',
        answer: 'हो। आफ्नो बजेट, श्रेणी, र डेलिभरेबलसहित तलबसहितको क्याम्पेन पोस्ट गर्नुहोस्, र मिल्ने TikTok क्रिएटरहरूले प्रस्तावसहित आवेदन दिन्छन्। तपाईंले निश्चित बजेटको सट्टा एक्सपोजर वा प्रोडक्ट प्रस्ताव गरिरहनुभएको छ भने निःशुल्क खुला इभेन्ट पनि पोस्ट गर्न सक्नुहुन्छ।',
      },
      {
        question: 'के Kolab का TikTok क्रिएटरहरू प्रमाणित छन्?',
        answer: 'क्रिएटर खाताहरू पहिचान प्रमाणीकरणबाट गुज्रन्छन्, जसमा नागरिकता-कागजात जाँच साथै इमेल र फोन प्रमाणीकरण समावेश छ, त्यसैले व्यवसायहरूलाई सहकार्य गर्नुअघि नै साँचो, प्रमाणयोग्य क्रिएटरसँग व्यवहार गरिरहेको थाहा हुन्छ।',
      },
      {
        question: 'TikTok क्याम्पेनका लागि भुक्तानी कसरी काम गर्छ?',
        answer: 'तलबसहितका क्याम्पेनहरूमा एस्क्रो-सुरक्षित भुक्तानी प्रयोग हुन्छ — तपाईंले तय गरेको बजेट सुरक्षित राखिन्छ र तपाईंले सम्पन्न काम स्वीकृत गरेपछि मात्र क्रिएटरलाई रिलिज हुन्छ, त्यसैले कुनै पनि पक्ष प्रतीक्षामा वा जोखिममा रहँदैन।',
      },
      {
        question: 'क्रिएटरहरूले Kolab मा कस्तो प्रकारको TikTok सामग्री बनाउन सक्छन्?',
        answer: `Kolab का क्रिएटरहरूले ${TIKTOK_CATEGORIES_NE.slice(0, 5).join(', ')}, र अरू धेरै श्रेणी सूचीबद्ध गर्छन्, त्यसैले तपाईंले क्याम्पेनलाई त्यस्तो क्रिएटरसँग मिलाउन सक्नुहुन्छ जसको सामान्य सामग्री पहिले नै तपाईंको ब्रान्डसँग मेल खान्छ।`,
      },
      {
        question: 'के TikTok क्रिएटरहरूलाई जोडिन न्यूनतम फलोअर संख्या चाहिन्छ?',
        answer: 'कुनै कडा न्यूनतम लागू हुँदैन। Kolab मा ब्रान्डहरूले क्रिएटरहरूलाई विशेष क्याम्पेनका लागि निच, सामग्री शैली, र दर्शक उपयुक्तताअनुसार मूल्याङ्कन गर्छन्, जसको अर्थ साना र बढ्दै गरेका TikTok खाताहरूले पनि तलबसहितको काम पाउन सक्छन्।',
      },
    ],
    related: [
      { label: 'कन्टेन्ट क्रिएटरहरूका लागि', path: '/content-creators', description: 'Kolab मा आफ्नो क्रिएटर प्रोफाइल बनाउनुहोस्।' },
      { label: 'Instagram क्रिएटरहरू', path: '/instagram-creators', description: 'नेपालका Instagram क्रिएटरहरू ब्राउज गर्नुहोस्।' },
      { label: 'क्रिएटर मार्केटप्लेस नेपाल', path: '/creator-marketplace-nepal', description: 'Kolab को सम्पूर्ण क्रिएटर मार्केटप्लेस अवलोकन।' },
      { label: 'ब्रान्डहरूका लागि', path: '/brands', description: 'आफ्नो अर्को क्याम्पेनका लागि क्रिएटरहरू भाडामा लिनुहोस्।' },
    ],
    cta: { heading: 'नेपालका TikTok क्रिएटरहरूसँग जोडिनुहोस्', sub: 'प्रोफाइलहरू ब्राउज गर्न र क्याम्पेन पोस्ट गर्न Kolab डाउनलोड गर्नुहोस्।' },
    sections: {
      whyMatters: {
        heading: 'नेपालका ब्रान्डहरूका लागि TikTok किन महत्त्वपूर्ण छ',
        paragraphs: [
          'TikTok नेपालमा ब्रान्डले युवा, उच्च संलग्न दर्शकसम्म पुग्ने सबैभन्दा छिटो तरिकाहरूमध्ये एक बनेको छ — पालिस गरिएका विज्ञापनद्वारा होइन, तर छोटो, स्वाभाविक महसुस हुने भिडियोहरूद्वारा: ट्रेन्ड साउन्ड, छिटो ट्युटोरियल, हास्य स्किट, र प्रोडक्ट मोमेन्ट जुन प्रोडक्ट मोमेन्ट जस्तो महसुस हुँदैन। यो ढाँचाले बारम्बार पोस्ट गर्ने र प्लेटफर्मको गतिलाई बुझ्ने क्रिएटरहरूलाई प्रतिफल दिन्छ, जुन ठ्याक्कै त्यही सीप हो जुन बाहिरबाट मूल्याङ्कन गर्न गाह्रो र फलोअर संख्याले मात्र गलत आँकलन गर्न सजिलो हुन्छ।',
          'Kolab TikTok पहुँच चाहने ब्रान्ड र पहिले नै त्यो पहुँच भएको क्रिएटरबीचको त्यो खाडल पुर्न अस्तित्वमा छ। खाताहरूलाई चिसो DM पठाउने र दरको अनुमान लगाउनुको सट्टा, व्यवसायहरूले श्रेणी, स्थान, र निच अनुसार प्रमाणित TikTok क्रिएटर प्रोफाइलहरू ब्राउज गर्न सक्छन्, र क्रिएटरहरूले फेला पारेर सिधै आवेदन दिने क्याम्पेन पोस्ट गर्न सक्छन्।',
        ],
      },
      whatBrandsGet: {
        heading: 'Kolab मा TikTok क्रिएटरहरूबाट ब्रान्डहरूले के पाउँछन्',
        benefits: [
          { title: 'निच अनुसार पत्ता लगाउनुहोस्', desc: 'तपाईंको क्याम्पेनका लागि उपयुक्तता फेला पार्न TikTok क्रिएटर प्रोफाइलहरू श्रेणी, स्थान, र प्लेटफर्म अनुसार फिल्टर गर्नुहोस्, जुन कुनै ठूलो संख्या मात्र होइन।' },
          { title: 'क्याम्पेन वा इभेन्ट पोस्ट गर्नुहोस्', desc: 'तलबसहितको क्याम्पेनका लागि बजेट र डेलिभरेबल तय गर्नुहोस्, वा सामग्री र एक्सपोजरको बदलामा निःशुल्क खुला इभेन्ट प्रस्ताव गर्नुहोस्।' },
          { title: 'सिधै म्यासेज गर्नुहोस्', desc: 'क्रिएटरले आवेदन दिएपछि, ब्रिफ, समयसीमा, र क्रिएटिभ दिशा एपभित्रै मिलाउनुहोस् — छरिएका DM हरू छैनन्।' },
          { title: 'एस्क्रो सुरक्षासहित भुक्तानी गर्नुहोस्', desc: 'क्याम्पेन बजेटहरू एस्क्रोमा राखिन्छन् र तपाईंले सम्पन्न TikTok सामग्री स्वीकृत गरेपछि रिलिज हुन्छन्।' },
        ],
      },
      categories: {
        heading: 'Kolab मा TikTok सामग्री श्रेणीहरू',
        paragraph: `Kolab का TikTok क्रिएटरहरूले ${TIKTOK_CATEGORIES_NE.join(', ')}, र अरू धेरै श्रेणी समेट्छन् — ट्रेन्ड-आधारित स्किट गर्ने काठमाडौंको हास्य क्रिएटरदेखि छिटो वर्कआउट क्लिप पोस्ट गर्ने पोखराको फिटनेस क्रिएटर, र ३०-सेकेन्डको क्लिपमा स्थानीय खानाको समीक्षा गर्ने चितवनको फुड क्रिएटरसम्म। तपाईंको क्याम्पेनलाई जुनसुकै छोटो-फर्म्याट निच चाहिए पनि, तपाईंले कसैलाई कहिल्यै नआजमाइएको ढाँचामा ब्रिफ गर्नुको सट्टा त्यस्तै किसिमको सामग्री पहिले नै बनाइरहेका क्रिएटरहरू फिल्टर गरेर फेला पार्न सक्नुहुन्छ।`,
        note: 'TikTok ट्रेन्डहरू छिटो बदलिने भएकाले, क्रिएटरहरूलाई ब्रिफलाई हालको ट्रेन्ड ढाँचामा ढाल्ने ठाउँ दिने क्याम्पेनहरू कडा, विज्ञापन-शैलीको स्क्रिप्टभन्दा प्लेटफर्मसँग बढी मेल खान्छन्।',
      },
      howToHire: {
        heading: 'नेपालमा TikTok क्रिएटर कसरी भाडामा लिने',
        items: [
          'Kolab मा व्यावसायिक खाता बनाउनुहोस् र तलबसहितको क्याम्पेन वा निःशुल्क खुला इभेन्ट पोस्ट गर्नुहोस्।',
          'आफ्नो श्रेणी, प्लेटफर्म (TikTok), बजेट वा प्रस्ताव, र नेपालभरि कुनै पनि स्थान लक्ष्यीकरण तय गर्नुहोस्।',
          'सिधै क्रिएटर प्रोफाइलहरू ब्राउज गर्नुहोस्, वा TikTok क्रिएटरहरूले तपाईंको क्याम्पेनमा पेश गरेका प्रस्तावहरू समीक्षा गर्नुहोस्।',
          'ब्रिफ, डेलिभरेबल, र समयसीमामा सहमत हुन छनोट गरिएका क्रिएटरहरूलाई एपमै म्यासेज गर्नुहोस्।',
          'सम्पन्न सामग्री स्वीकृत गर्नुहोस् र Kolab को एस्क्रो-सुरक्षित प्रणालीमार्फत भुक्तानी रिलिज गर्नुहोस्।',
          'सहकार्य सकिएपछि समीक्षा छोड्नुहोस्, भविष्यका क्याम्पेनका लागि ट्र्याक रेकर्ड बनाउँदै।',
        ],
      },
      trust: {
        heading: 'भरोसामा बनेको, गति-आधारित प्लेटफर्मका लागि',
        paragraph: 'TikTok सहकार्यहरू प्रायः छिटो चल्छन्, जुन ठ्याक्कै त्यही ठाउँ हो जहाँ अनौपचारिक क्रिएटर-ब्रान्ड डिलहरू बिग्रिने गर्छन् — अस्पष्ट ब्रिफ, पहिचानको कुनै प्रमाण नहुने, ढिलो वा कहिल्यै नआउने भुक्तानी। Kolab ले पहिचान-प्रमाणित क्रिएटर खाताहरू, स्वीकृतिमा मात्र रिलिज हुने एस्क्रो-सुरक्षित भुक्तानीहरू, र इमानदार सहकार्य-पछिका समीक्षाहरूले त्यो जोखिम नियन्त्रणमा राख्छ, त्यसैले छिटो चल्ने TikTok डिल जोखिमपूर्ण हुनुपर्दैन।',
      },
    },
  },
};

export function TikTokCreatorsPage() {
  return (
    <LandingLanguageProvider>
      <TikTokCreatorsPageInner />
    </LandingLanguageProvider>
  );
}

function TikTokCreatorsPageInner() {
  const { lang, d } = useLandingLanguage();
  const t = COPY[lang];

  return (
    <ContentPageLayout
      seo={{
        title: t.seo.title,
        description: t.seo.description,
        path: '/tiktok-creators',
        keywords: ['TikTok creator Nepal', 'TikTok Nepal', 'hire TikTok creator Nepal', 'hire TikTok influencers Nepal', 'TikTok influencers Nepal', 'TikTok creators Nepal'],
        jsonLd: webPageSchema({ path: '/tiktok-creators', title: 'TikTok Creators in Nepal | Kolab', description: 'Discover and hire TikTok creators in Nepal on Kolab.' }),
      }}
      breadcrumb={[{ name: d.contentPage.home, path: '/' }, { name: t.breadcrumbName, path: '/tiktok-creators' }]}
      icon={Music2}
      eyebrow={t.eyebrow}
      heading={t.heading}
      intro={t.intro}
      faqs={t.faqs}
      related={t.related}
      cta={t.cta}
    >
      <ContentSection heading={t.sections.whyMatters.heading}>
        {t.sections.whyMatters.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
      </ContentSection>

      <ContentSection heading={t.sections.whatBrandsGet.heading}>
        <BenefitGrid
          items={t.sections.whatBrandsGet.benefits.map((b, i) => ({ icon: WHAT_BRANDS_GET_ICONS[i], title: b.title, desc: b.desc }))}
        />
      </ContentSection>

      <ContentSection heading={t.sections.categories.heading}>
        <p>{t.sections.categories.paragraph}</p>
        <p className="flex items-start gap-2.5">
          <TrendingUp size={18} className="mt-0.5 flex-shrink-0 text-brand-orange" />
          <span>{t.sections.categories.note}</span>
        </p>
      </ContentSection>

      {/* Real public creators (hidden below 3 — see FeaturedCreators). */}
      <FeaturedCreators filter={{ platforms: ['tiktok'] }} label={lang === 'ne' ? 'TikTok क्रिएटरहरू' : 'TikTok creators'} searchQuery="tiktok creators" />

      <ContentSection heading={t.sections.howToHire.heading}>
        <ContentList items={t.sections.howToHire.items} />
      </ContentSection>

      <ContentSection heading={t.sections.trust.heading}>
        <p>{t.sections.trust.paragraph}</p>
      </ContentSection>
    </ContentPageLayout>
  );
}
