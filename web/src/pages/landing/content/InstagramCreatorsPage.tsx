import { Camera, Compass, Handshake, Heart, MessageSquare, ShieldCheck } from 'lucide-react';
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
const INSTAGRAM_CATEGORIES_EN = ['Fashion', 'Beauty', 'Travel', 'Lifestyle', 'Home & Living', 'Food & Beverage', 'Photography', 'Fitness & Health'];
const INSTAGRAM_CATEGORIES_NE = ['फेसन', 'ब्युटी', 'ट्राभल', 'लाइफस्टाइल', 'घर र सजावट', 'खाना र पेय', 'फोटोग्राफी', 'फिटनेस र स्वास्थ्य'];

const COPY = {
  en: {
    seo: {
      title: 'Find Instagram Influencers & Creators in Nepal',
      description: 'Find Instagram influencers and creators in Nepal on Kolab. Browse Nepali Instagram creator profiles by category and collaborate on paid campaigns.',
    },
    breadcrumbName: 'Instagram Creators',
    eyebrow: 'Instagram Creators',
    heading: 'Instagram Creators & Influencers in Nepal',
    intro: "From fashion lookbooks in Kathmandu to travel reels shot around Pokhara's lakeside, Instagram is where Nepal's creator economy is most visual. Kolab connects brands with Instagram creators and influencers across the country, and gives creators a straightforward way to turn a strong feed and engaged following into paid collaborations.",
    faqs: [
      {
        question: 'How do I find Instagram influencers in Nepal on Kolab?',
        answer: 'Browse creator profiles and filter by platform (Instagram), category, and location anywhere in Nepal. Profiles show the creator’s niche and connected platforms, so you can shortlist influencers whose feed and audience already match your brand.',
      },
      {
        question: 'Can I hire an Instagram creator for a paid campaign?',
        answer: 'Yes. Post a paid campaign with your budget, category, and deliverables — feed posts, Reels, or Stories — and Instagram creators who fit can apply with a proposal. Free open events are also an option if you’re offering product or exposure instead of a budget.',
      },
      {
        question: 'Are Instagram influencers on Kolab verified?',
        answer: 'Creator profiles go through identity verification, including citizenship-document checks along with email and phone verification, so businesses can confirm they’re working with a real, verifiable creator.',
      },
      {
        question: 'How does payment work for an Instagram collaboration?',
        answer: 'Paid campaigns use escrow-protected payments — your budget is held securely and released to the creator once you approve the delivered content, protecting both sides of the collaboration.',
      },
      {
        question: 'What Instagram content categories are available on Kolab?',
        answer: `Instagram creators on Kolab cover categories like ${INSTAGRAM_CATEGORIES_EN.slice(0, 5).join(', ')}, and more, so you can match a campaign to a creator whose usual content style fits your brand.`,
      },
      {
        question: 'Do I need a large following to be hired as an Instagram creator?',
        answer: 'No strict follower minimum applies. Brands evaluate creators by niche, content quality, and audience fit for a specific campaign, so micro-influencers with an engaged, relevant following can be hired too.',
      },
    ],
    related: [
      { label: 'For Content Creators', path: '/content-creators', description: 'Build your creator profile on Kolab.' },
      { label: 'TikTok Creators', path: '/tiktok-creators', description: 'Browse TikTok creators in Nepal.' },
      { label: 'Creator Marketplace Nepal', path: '/creator-marketplace-nepal', description: "Kolab's full creator marketplace overview." },
      { label: 'For Brands', path: '/brands', description: 'Hire creators for your next campaign.' },
    ],
    cta: { heading: 'Connect with Instagram Creators in Nepal', sub: 'Download Kolab to browse profiles and post campaigns.' },
    sections: {
      whyMatters: {
        heading: 'Why Instagram matters for brands in Nepal',
        paragraphs: [
          "Instagram is still where a lot of purchase decisions in Nepal start — a fashion feed that sets a look, a travel reel that sells a destination, a beauty tutorial that makes a product feel worth trying. It's a platform built around image and consistency, which means the creators who do well on it tend to have a clear visual identity: a defined aesthetic, a niche, and an audience that trusts their taste.",
          "Finding that fit from outside the platform is hard — a high follower count doesn't tell you whether a creator's feed actually matches your brand's look. Kolab makes that matching process direct: browse Instagram creator profiles filtered by category and location, see their niche up front, and post a campaign that the right creators can apply to.",
        ],
      },
      whatBrandsGet: {
        heading: 'What brands get from Instagram creators on Kolab',
        benefits: [
          { title: 'Browse by category', desc: 'Filter Instagram creator profiles by niche, platform, and location to shortlist a look and audience that fits.' },
          { title: 'Post a campaign or event', desc: 'Set a budget and deliverables — Reels, feed posts, Stories — for a paid campaign, or offer a free open event.' },
          { title: 'Message directly', desc: 'Coordinate creative direction, shot list, and timeline in-app once a creator applies to your campaign.' },
          { title: 'Pay with escrow protection', desc: 'Budgets are held in escrow and released once you approve the finished Instagram content.' },
        ],
      },
      categories: {
        heading: 'Instagram content categories on Kolab',
        paragraph: `Instagram creators on Kolab list categories including ${INSTAGRAM_CATEGORIES_EN.join(', ')}, and more — from a Lalitpur fashion creator building outfit content around local boutiques, to a Bhaktapur product creator shooting flat-lay Reels, to a travel creator covering Chitwan and beyond for Reels. Filtering by category means a brand looking for, say, a beauty-focused Instagram creator in Kathmandu doesn't have to sift through unrelated profiles to find one.`,
        note: "Because Instagram spans feed posts, Reels, and Stories, it's worth specifying which format matters most for your campaign when you post it — a creator strong in Reels isn't automatically the right fit for a polished feed post, and vice versa.",
      },
      howToHire: {
        heading: 'How to hire an Instagram creator in Nepal',
        items: [
          'Create a business account on Kolab and post a paid campaign or a free open event.',
          'Set your category, platform (Instagram), budget or offer, and location targeting anywhere in Nepal.',
          'Browse Instagram creator profiles directly, or review proposals submitted to your campaign.',
          'Message shortlisted creators in-app to align on the brief, format, and deadline.',
          'Approve the delivered content and release payment through Kolab’s escrow-protected system.',
          'Leave a review once the collaboration wraps, building a record for future campaigns.',
        ],
      },
      trust: {
        heading: 'Verified creators, protected payments',
        paragraph: "A brand's Instagram budget is only well spent if the creator behind the profile is real and the payment actually reaches them for the work delivered. Kolab verifies creator identity with citizenship-document checks alongside email and phone verification, holds paid-campaign budgets in escrow until you approve the content, and closes every collaboration with a transparent review — so choosing an Instagram creator on Kolab comes with more certainty than a cold DM ever could.",
      },
    },
  },
  ne: {
    seo: {
      title: 'Find Instagram Influencers & Creators in Nepal',
      description: 'Find Instagram influencers and creators in Nepal on Kolab. Browse Nepali Instagram creator profiles by category and collaborate on paid campaigns.',
    },
    breadcrumbName: 'Instagram क्रिएटरहरू',
    eyebrow: 'Instagram क्रिएटरहरू',
    heading: 'नेपालमा Instagram क्रिएटर र इन्फ्लुएन्सरहरू',
    intro: 'काठमाडौंका फेसन लुकबुकदेखि पोखराको तालको किनारमा खिचिएका ट्राभल रिलसम्म, Instagram नै हो जहाँ नेपालको क्रिएटर इकोनोमी सबैभन्दा भिजुअल देखिन्छ। Kolab ले देशभरका Instagram क्रिएटर र इन्फ्लुएन्सरहरूलाई ब्रान्डहरूसँग जोड्छ, र क्रिएटरहरूलाई बलियो फिड र संलग्न फलोअरलाई तलबसहितको सहकार्यमा बदल्ने सीधा तरिका दिन्छ।',
    faqs: [
      {
        question: 'Kolab मा नेपालका Instagram इन्फ्लुएन्सरहरू कसरी फेला पार्ने?',
        answer: 'क्रिएटर प्रोफाइलहरू ब्राउज गर्नुहोस् र प्लेटफर्म (Instagram), श्रेणी, र नेपालभरि कुनै पनि स्थान अनुसार फिल्टर गर्नुहोस्। प्रोफाइलहरूले क्रिएटरको निच र जोडिएका प्लेटफर्महरू देखाउँछन्, त्यसैले तपाईंले फिड र दर्शक पहिले नै तपाईंको ब्रान्डसँग मेल खाने इन्फ्लुएन्सरहरूको छोटो सूची बनाउन सक्नुहुन्छ।',
      },
      {
        question: 'के म तलबसहितको क्याम्पेनका लागि Instagram क्रिएटर भाडामा लिन सक्छु?',
        answer: 'हो। आफ्नो बजेट, श्रेणी, र डेलिभरेबल — फिड पोस्ट, Reels, वा Stories — सहितको तलबसहितको क्याम्पेन पोस्ट गर्नुहोस्, र मिल्ने Instagram क्रिएटरहरूले प्रस्तावसहित आवेदन दिन्छन्। तपाईंले बजेटको सट्टा प्रोडक्ट वा एक्सपोजर प्रस्ताव गरिरहनुभएको छ भने निःशुल्क खुला इभेन्ट पनि एउटा विकल्प हो।',
      },
      {
        question: 'के Kolab का Instagram इन्फ्लुएन्सरहरू प्रमाणित छन्?',
        answer: 'क्रिएटर प्रोफाइलहरू पहिचान प्रमाणीकरणबाट गुज्रन्छन्, जसमा नागरिकता-कागजात जाँच साथै इमेल र फोन प्रमाणीकरण समावेश छ, त्यसैले व्यवसायहरूले साँचो, प्रमाणयोग्य क्रिएटरसँग काम गरिरहेको पुष्टि गर्न सक्छन्।',
      },
      {
        question: 'Instagram सहकार्यका लागि भुक्तानी कसरी काम गर्छ?',
        answer: 'तलबसहितका क्याम्पेनहरूमा एस्क्रो-सुरक्षित भुक्तानी प्रयोग हुन्छ — तपाईंको बजेट सुरक्षित राखिन्छ र तपाईंले डेलिभर गरिएको सामग्री स्वीकृत गरेपछि मात्र क्रिएटरलाई रिलिज हुन्छ, जसले सहकार्यका दुवै पक्षलाई सुरक्षित राख्छ।',
      },
      {
        question: 'Kolab मा कस्ता Instagram सामग्री श्रेणीहरू उपलब्ध छन्?',
        answer: `Kolab का Instagram क्रिएटरहरूले ${INSTAGRAM_CATEGORIES_NE.slice(0, 5).join(', ')}, र अरू धेरै श्रेणी समेट्छन्, त्यसैले तपाईंले क्याम्पेनलाई त्यस्तो क्रिएटरसँग मिलाउन सक्नुहुन्छ जसको सामान्य सामग्री शैली तपाईंको ब्रान्डसँग मेल खान्छ।`,
      },
      {
        question: 'Instagram क्रिएटरको रूपमा भाडामा लिइन ठूलो फलोअर संख्या चाहिन्छ कि?',
        answer: 'कुनै कडा न्यूनतम फलोअर लागू हुँदैन। ब्रान्डहरूले क्रिएटरहरूलाई विशेष क्याम्पेनका लागि निच, सामग्री गुणस्तर, र दर्शक उपयुक्तताअनुसार मूल्याङ्कन गर्छन्, त्यसैले संलग्न, सान्दर्भिक फलोअर भएका माइक्रो-इन्फ्लुएन्सरहरू पनि भाडामा लिन सकिन्छ।',
      },
    ],
    related: [
      { label: 'कन्टेन्ट क्रिएटरहरूका लागि', path: '/content-creators', description: 'Kolab मा आफ्नो क्रिएटर प्रोफाइल बनाउनुहोस्।' },
      { label: 'TikTok क्रिएटरहरू', path: '/tiktok-creators', description: 'नेपालका TikTok क्रिएटरहरू ब्राउज गर्नुहोस्।' },
      { label: 'क्रिएटर मार्केटप्लेस नेपाल', path: '/creator-marketplace-nepal', description: 'Kolab को सम्पूर्ण क्रिएटर मार्केटप्लेस अवलोकन।' },
      { label: 'ब्रान्डहरूका लागि', path: '/brands', description: 'आफ्नो अर्को क्याम्पेनका लागि क्रिएटरहरू भाडामा लिनुहोस्।' },
    ],
    cta: { heading: 'नेपालका Instagram क्रिएटरहरूसँग जोडिनुहोस्', sub: 'प्रोफाइलहरू ब्राउज गर्न र क्याम्पेन पोस्ट गर्न Kolab डाउनलोड गर्नुहोस्।' },
    sections: {
      whyMatters: {
        heading: 'नेपालका ब्रान्डहरूका लागि Instagram किन महत्त्वपूर्ण छ',
        paragraphs: [
          'नेपालमा धेरैजसो खरिद निर्णयहरू अझै पनि Instagram बाटै सुरु हुन्छन् — लुक तय गर्ने फेसन फिड, कुनै गन्तव्य बेच्ने ट्राभल रिल, प्रोडक्टलाई प्रयास गर्न लायक महसुस गराउने ब्युटी ट्युटोरियल। यो इमेज र निरन्तरतामा बनेको प्लेटफर्म हो, जसको अर्थ यहाँ राम्रो गर्ने क्रिएटरहरूको प्रायः स्पष्ट भिजुअल पहिचान हुन्छ: एउटा तय गरिएको सौन्दर्यशैली, एउटा निच, र उनीहरूको रुचिमा भरोसा गर्ने दर्शक।',
          'प्लेटफर्म बाहिरबाट त्यो उपयुक्तता फेला पार्नु गाह्रो छ — धेरै फलोअर संख्याले क्रिएटरको फिड साँच्चै तपाईंको ब्रान्डको लुकसँग मेल खान्छ कि खाँदैन भन्ने बताउँदैन। Kolab ले त्यो मिलान प्रक्रिया सीधा बनाउँछ: श्रेणी र स्थानअनुसार फिल्टर गरिएका Instagram क्रिएटर प्रोफाइलहरू ब्राउज गर्नुहोस्, उनीहरूको निच अगाडि नै हेर्नुहोस्, र सही क्रिएटरहरूले आवेदन दिन सक्ने क्याम्पेन पोस्ट गर्नुहोस्।',
        ],
      },
      whatBrandsGet: {
        heading: 'Kolab मा Instagram क्रिएटरहरूबाट ब्रान्डहरूले के पाउँछन्',
        benefits: [
          { title: 'श्रेणी अनुसार ब्राउज गर्नुहोस्', desc: 'मिल्ने लुक र दर्शकको छोटो सूची बनाउन Instagram क्रिएटर प्रोफाइलहरू निच, प्लेटफर्म, र स्थान अनुसार फिल्टर गर्नुहोस्।' },
          { title: 'क्याम्पेन वा इभेन्ट पोस्ट गर्नुहोस्', desc: 'तलबसहितको क्याम्पेनका लागि बजेट र डेलिभरेबल — Reels, फिड पोस्ट, Stories — तय गर्नुहोस्, वा निःशुल्क खुला इभेन्ट प्रस्ताव गर्नुहोस्।' },
          { title: 'सिधै म्यासेज गर्नुहोस्', desc: 'क्रिएटरले तपाईंको क्याम्पेनमा आवेदन दिएपछि क्रिएटिभ दिशा, शट लिस्ट, र समयसीमा एपभित्रै मिलाउनुहोस्।' },
          { title: 'एस्क्रो सुरक्षासहित भुक्तानी गर्नुहोस्', desc: 'बजेटहरू एस्क्रोमा राखिन्छन् र तपाईंले सम्पन्न Instagram सामग्री स्वीकृत गरेपछि रिलिज हुन्छन्।' },
        ],
      },
      categories: {
        heading: 'Kolab मा Instagram सामग्री श्रेणीहरू',
        paragraph: `Kolab का Instagram क्रिएटरहरूले ${INSTAGRAM_CATEGORIES_NE.join(', ')}, र अरू धेरै श्रेणी सूचीबद्ध गर्छन् — स्थानीय बुटिकहरूको वरिपरि आउटफिट सामग्री बनाउने ललितपुरको फेसन क्रिएटरदेखि, फ्ल्याट-ले Reels बनाउने भक्तपुरको प्रोडक्ट क्रिएटर, र Reels का लागि चितवन र त्यसभन्दा बाहिर कभर गर्ने ट्राभल क्रिएटरसम्म। श्रेणी अनुसार फिल्टर गर्नु भनेको, उदाहरणका लागि, काठमाडौंमा ब्युटी-केन्द्रित Instagram क्रिएटर खोज्ने ब्रान्डले सम्बन्धित नभएका प्रोफाइलहरू छान्नु पर्दैन।`,
        note: 'Instagram फिड पोस्ट, Reels, र Stories सबैमा फैलिने भएकाले, क्याम्पेन पोस्ट गर्दा कुन ढाँचा सबैभन्दा महत्त्वपूर्ण छ भनी स्पष्ट पार्नु राम्रो हुन्छ — Reels मा बलियो क्रिएटर स्वतः पालिस गरिएको फिड पोस्टका लागि उपयुक्त हुँदैन, र उल्टो पनि त्यस्तै हो।',
      },
      howToHire: {
        heading: 'नेपालमा Instagram क्रिएटर कसरी भाडामा लिने',
        items: [
          'Kolab मा व्यावसायिक खाता बनाउनुहोस् र तलबसहितको क्याम्पेन वा निःशुल्क खुला इभेन्ट पोस्ट गर्नुहोस्।',
          'आफ्नो श्रेणी, प्लेटफर्म (Instagram), बजेट वा प्रस्ताव, र नेपालभरि कुनै पनि स्थान लक्ष्यीकरण तय गर्नुहोस्।',
          'सिधै Instagram क्रिएटर प्रोफाइलहरू ब्राउज गर्नुहोस्, वा तपाईंको क्याम्पेनमा पेश गरिएका प्रस्तावहरू समीक्षा गर्नुहोस्।',
          'ब्रिफ, ढाँचा, र समयसीमामा सहमत हुन छनोट गरिएका क्रिएटरहरूलाई एपमै म्यासेज गर्नुहोस्।',
          'डेलिभर गरिएको सामग्री स्वीकृत गर्नुहोस् र Kolab को एस्क्रो-सुरक्षित प्रणालीमार्फत भुक्तानी रिलिज गर्नुहोस्।',
          'सहकार्य सकिएपछि समीक्षा छोड्नुहोस्, भविष्यका क्याम्पेनका लागि रेकर्ड बनाउँदै।',
        ],
      },
      trust: {
        heading: 'प्रमाणित क्रिएटरहरू, सुरक्षित भुक्तानीहरू',
        paragraph: 'ब्रान्डको Instagram बजेट राम्रोसँग खर्च हुन्छ मात्र यदि प्रोफाइलको पछाडिको क्रिएटर साँचो छ र भुक्तानी साँच्चै डेलिभर गरिएको कामको लागि उनीहरूसम्म पुग्छ भने। Kolab ले नागरिकता-कागजात जाँच साथै इमेल र फोन प्रमाणीकरणद्वारा क्रिएटरको पहिचान प्रमाणित गर्छ, तपाईंले सामग्री स्वीकृत नगरेसम्म तलबसहितको क्याम्पेन बजेट एस्क्रोमा राख्छ, र हरेक सहकार्यलाई पारदर्शी समीक्षासहित बन्द गर्छ — त्यसैले Kolab मा Instagram क्रिएटर छान्दा चिसो DM भन्दा बढी निश्चितता मिल्छ।',
      },
    },
  },
};

export function InstagramCreatorsPage() {
  return (
    <LandingLanguageProvider>
      <InstagramCreatorsPageInner />
    </LandingLanguageProvider>
  );
}

function InstagramCreatorsPageInner() {
  const { lang, d } = useLandingLanguage();
  const t = COPY[lang];

  return (
    <ContentPageLayout
      seo={{
        title: t.seo.title,
        description: t.seo.description,
        path: '/instagram-creators',
        keywords: ['Instagram influencer Nepal', 'Instagram Nepal', 'hire Instagram influencer Nepal', 'hire Instagram influencers Nepal', 'Instagram influencers Nepal', 'Instagram content creators Nepal'],
        jsonLd: webPageSchema({ path: '/instagram-creators', title: 'Instagram Creators & Influencers in Nepal | Kolab', description: 'Find and hire Instagram creators and influencers in Nepal on Kolab.' }),
      }}
      breadcrumb={[{ name: d.contentPage.home, path: '/' }, { name: t.breadcrumbName, path: '/instagram-creators' }]}
      icon={Camera}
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
          <Heart size={18} className="mt-0.5 flex-shrink-0 text-brand-orange" />
          <span>{t.sections.categories.note}</span>
        </p>
      </ContentSection>

      {/* Real public creators (hidden below 3 — see FeaturedCreators). */}
      <FeaturedCreators filter={{ platforms: ['instagram'] }} label={lang === 'ne' ? 'Instagram क्रिएटरहरू' : 'Instagram creators'} searchQuery="instagram creators" />

      <ContentSection heading={t.sections.howToHire.heading}>
        <ContentList items={t.sections.howToHire.items} />
      </ContentSection>

      <ContentSection heading={t.sections.trust.heading}>
        <p>{t.sections.trust.paragraph}</p>
      </ContentSection>
    </ContentPageLayout>
  );
}
