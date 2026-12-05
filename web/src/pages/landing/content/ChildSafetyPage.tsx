import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Mail } from 'lucide-react';
import { ContentPageLayout } from './ContentPageLayout';
import { ContentSection, ContentList } from '../components/ContentBlocks';
import { organizationSchema, webPageSchema } from '../../../lib/seo/schema';
import { LandingLanguageProvider, useLandingLanguage } from '../context/LanguageContext';

// Kolab Child Safety Standards — the public page Google Play's Child Safety
// Standards policy asks social apps to publish (standards against CSAE, an
// in-app reporting route, CSAM handling, legal compliance, a named contact).
//
// HONESTY RULE: every statement about what Kolab *does* must match what is
// actually built (see docs/UGC_SAFETY.md and docs/CHILD_SAFETY_COMPLIANCE.md).
// Kolab does NOT run CSAM hash-matching, does NOT verify every user's age
// with ID, and has NO formal reporting partnership with any hotline. Don't
// add wording that implies otherwise without shipping the capability first.
//
// English-only on purpose: a policy document must not drift between
// translations. Add a Nepali version only once it has been legally reviewed.

const PATH = '/child-safety';
const EMAIL = 'info@kolab.com.np';
const EFFECTIVE_DATE = '5 December 2026';
const LAST_UPDATED = '5 December 2026';

const SEO_TITLE = 'Child Safety Standards | Kolab';
const SEO_DESCRIPTION =
  'Kolab’s standards against child sexual abuse and exploitation (CSAE): zero tolerance, 18+ eligibility, in-app reporting, moderation, CSAM handling and our child safety contact.';

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-[16px] font-bold text-ink dark:text-white">{children}</h3>;
}

function Mailto() {
  return (
    <a href={`mailto:${EMAIL}?subject=Child%20safety%20report`} className="font-semibold text-violet underline-offset-2 hover:underline">
      {EMAIL}
    </a>
  );
}

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-violet underline-offset-2 hover:underline">
      {children}
    </a>
  );
}

export function ChildSafetyPage() {
  return (
    <LandingLanguageProvider>
      <ChildSafetyPageInner />
    </LandingLanguageProvider>
  );
}

function ChildSafetyPageInner() {
  const { d } = useLandingLanguage();

  return (
    <ContentPageLayout
      seo={{
        title: SEO_TITLE,
        description: SEO_DESCRIPTION,
        path: PATH,
        keywords: ['Kolab child safety', 'child safety standards', 'CSAE policy', 'report child abuse Nepal'],
        jsonLd: [organizationSchema(), webPageSchema({ path: PATH, title: SEO_TITLE, description: SEO_DESCRIPTION })],
      }}
      breadcrumb={[{ name: d.contentPage.home, path: '/' }, { name: 'Child Safety Standards', path: PATH }]}
      eyebrow="Kolab Technologies Pvt. Ltd."
      heading="Child Safety Standards"
      intro="Kolab has zero tolerance for child sexual abuse and exploitation (CSAE). These standards explain what is prohibited, who must follow them, how to report a concern, and how we respond."
      related={[
        { label: 'Trust & Safety', path: '/trust-and-safety', description: 'How collaboration on Kolab is kept safe.' },
        { label: 'Community Guidelines', path: '/community-guidelines', description: 'The rules every Kolab user agrees to.' },
        { label: 'Terms of Service', path: '/terms', description: 'The full terms that govern using Kolab.' },
        { label: 'Privacy Policy', path: '/privacy', description: 'How personal information is collected and used.' },
      ]}
      hideBreadcrumb
    >
      <p className="-mt-8 text-sm text-ink-soft dark:text-white/70">
        Effective date: {EFFECTIVE_DATE} · Last updated: {LAST_UPDATED}
      </p>

      {/* Urgent-help callout first: someone landing here may need it now. */}
      <div className="rounded-2xl border border-brand-orange/30 bg-brand-orange/[0.06] p-5 sm:p-6">
        <p className="flex items-center gap-2 text-[15px] font-bold text-ink dark:text-white">
          <AlertTriangle size={18} className="text-brand-orange" />
          If a child is in immediate danger
        </p>
        <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink-soft dark:text-white">
          <p>
            Contact Nepal Police on <strong>100</strong> or Child Helpline Nepal on <strong>1098</strong> straight away. Kolab is not an
            emergency service and cannot respond in real time.
          </p>
          <p>
            Then tell us: report the profile, message or content in the Kolab app, or email <Mailto /> with the subject “Child
            safety report”. Do not download, screenshot, forward or re-share sexual images of a child, even to report them.
          </p>
        </div>
      </div>

      <ContentSection heading="At a glance">
        <ContentList
          items={[
            'Kolab is for adults only: you must be at least 18 to create or use an account.',
            'Any sexual content involving a minor, grooming, sextortion or exploitation of a child is banned and leads to permanent removal from Kolab.',
            'Any profile, event, competition, competition entry, portfolio item, chat message or submitted deliverable can be reported in the app. Child-exploitation reports are given the highest priority.',
            'We remove harmful content, suspend or terminate accounts, keep evidence securely, and report suspected crimes to the authorities where the law requires it or it is appropriate.',
            `Child safety contact: ${EMAIL}`,
          ]}
        />
      </ContentSection>

      <ContentSection heading="1. Introduction">
        <p>
          Kolab is a platform run by Kolab Technologies Pvt. Ltd., a company registered in Nepal. It connects content creators with
          businesses, brands and organisations for paid campaigns, events, competitions and other creative work. Users create
          profiles, apply for opportunities, message each other, and upload images, videos and deliverables.
        </p>
        <p>
          Any platform where people meet and share content can be misused to harm children. Kolab is built for adults doing
          professional work, and we do not accept our platform being used to sexualise, exploit, groom, harass or endanger a child
          in any way. These standards set out the rules and how we enforce them. In these standards a <strong>child</strong> or{' '}
          <strong>minor</strong> is anyone under 18, which matches the definition in Nepal’s Act Relating to Children, 2075 (2018).
        </p>
      </ContentSection>

      <ContentSection heading="2. Who these standards apply to">
        <p>These standards apply to everyone who uses or works on Kolab, on the mobile apps and on kolab.com.np:</p>
        <ContentList
          items={[
            'Creators, including individuals, teams and agencies.',
            'Business accounts, brands and organisations.',
            'Event, campaign and competition organisers.',
            'Anyone else using Kolab, including visitors browsing public pages.',
            'Kolab staff, administrators and moderators.',
            'Third parties that work with Kolab or run activities through the platform.',
          ]}
        />
        <p>
          They apply to everything on Kolab: profiles, bios, photos, portfolio items, events, competitions and entries, applications,
          proposals, chat messages, attachments and campaign deliverables. They also apply to conduct off the platform that starts
          on Kolab, such as moving a conversation that began in Kolab chat to another app.
        </p>
      </ContentSection>

      <ContentSection heading="3. Zero-tolerance policy">
        <p>Kolab has zero tolerance for the following. Breaking any one of these rules is enough for permanent removal:</p>
        <ContentList
          items={[
            'Child sexual abuse and exploitation (CSAE) of any kind.',
            'Child sexual abuse material (CSAM), including real, drawn, computer-generated and AI-generated material.',
            'Grooming: building trust with a child, or with a child’s carer, in order to sexually abuse or exploit the child.',
            'Sexual harassment of a minor, or sexual or otherwise inappropriate messages to or about a minor.',
            'Sextortion: threatening to share a child’s intimate images, or using them to demand money, more images or a meeting.',
            'Trafficking of children, or recruiting children for sexual or exploitative work.',
            'Encouraging, helping, praising or promoting child abuse.',
            'Sharing or asking for sexually explicit images, videos or messages involving a minor.',
            'Trying to arrange an inappropriate meeting with a child, whether online or in person.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="4. Age requirements and account safety">
        <Sub>4.1 Minimum age</Sub>
        <p>
          Kolab is for users <strong>aged 18 or over</strong>. Before signing up or logging in, every user must accept the Terms of
          Service and Community Guidelines and give their date of birth. The app does not let anyone under the minimum age continue.
          Creator and business accounts must be held by an adult. A business account must be managed by an adult with authority to
          act for the business.
        </p>
        <Sub>4.2 How we identify underage accounts</Sub>
        <p>
          The date of birth is declared by the user. It is not checked against ID at sign-up. We look into a possible underage
          account when:
        </p>
        <ContentList
          items={[
            'A user reports an account as belonging to a minor, or reports content as inappropriate for the app’s age rating.',
            'A profile, its content or its messages suggest the user is under 18.',
            'Information found during identity verification or a moderation review shows the user is under 18.',
          ]}
        />
        <Sub>4.3 What happens when a user is under 18</Sub>
        <ContentList
          items={[
            'The account is restricted straight away while we review it, so it cannot message, apply, publish or upload.',
            'If we confirm the user is under 18, the account is closed. We may ask for proof of age before deciding.',
            'Any adult who knowingly dealt with a minor on Kolab in breach of these standards is investigated under section 7.',
            'We keep a record of the decision, but only the information needed to support it (see section 11).',
          ]}
        />
        <Sub>4.4 Minors in campaign content</Sub>
        <p>
          Minors may not hold Kolab accounts. If an adult creator’s campaign content features a child, for example a family product
          shoot, the content must be non-sexual and fit for the child’s age. The creator must be the child’s parent or legal
          guardian, or have the guardian’s permission, and the child must be supervised throughout. No business may ask for, pay for
          or approve content that sexualises, endangers or exploits a child. A business may not ask to deal with a child directly.
        </p>
      </ContentSection>

      <ContentSection heading="5. Prohibited content and activities">
        <p>Besides the zero-tolerance list in section 3, the following is not allowed on Kolab:</p>
        <ContentList
          items={[
            'Sexualised images or videos of minors, including suggestive poses, clothing or captions, or content that draws sexual attention to a child’s body.',
            'Campaigns, events, competitions or briefs that sexualise minors, aim sexual content at minors, or treat children as a sexual subject.',
            'Asking anyone for photos or videos of a child that are private, intimate, inappropriate, or unrelated to an agreed and appropriate brief.',
            'Grooming or manipulation, such as flattery, gifts, payments or promises of work used to win a child’s trust, or asking for secrecy.',
            'Harassment, bullying, threats or humiliation aimed at a minor.',
            'Recruitment or “collaboration” offers that are a cover for exploiting children, including modelling or casting calls that ask for private contact with a child.',
            'Using Kolab in any other way to find, contact, groom or exploit a child, or to advertise or share material that does.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="6. Reporting a concern">
        <Sub>6.1 Report in the app</Sub>
        <p>Anyone signed in to the Kolab app or website can report:</p>
        <ContentList
          items={[
            'Creator and business profiles: use the ⋯ menu on the profile.',
            'Events, campaigns and competitions: use the ⋯ menu on the listing.',
            'Competition entries and portfolio items: use the report option on the item.',
            'Chat messages: long-press the message and choose Report, or use Report in the chat header.',
            'Submitted campaign deliverables: businesses can use “Raise an issue” on the work.',
          ]}
        />
        <p>
          For a child safety concern, choose <strong>“Exploitation or unsafe content”</strong> or{' '}
          <strong>“Content inappropriate for the app’s age rating”</strong>. Our moderation team treats both as urgent. You can also
          block the account so it can no longer contact you or appear in your feeds.
        </p>
        <Sub>6.2 Report by email</Sub>
        <p>
          You do not need a Kolab account to report. Email <Mailto /> with the subject “Child safety report”. Where you can, include
          the profile name or link, what happened and when. <strong>Do not attach sexual images of a child.</strong> Describe them and
          tell us where they are on Kolab instead.
        </p>
        <Sub>6.3 How reports are reviewed</Sub>
        <ContentList
          items={[
            'Every in-app report is saved and goes to Kolab’s moderation dashboard. Our moderators are alerted.',
            'Child-exploitation and age-rating reports are marked urgent and reviewed before other reports.',
            'Emailed reports are reviewed by the same moderation team and recorded alongside in-app reports.',
            'We decide whether the report is valid, take action under section 7, and record the outcome.',
          ]}
        />
        <Sub>6.4 Protection for people who report</Sub>
        <p>
          Reports are confidential. The person you report is not told who reported them. We do not tolerate retaliation against
          anyone who reports in good faith, and retaliation is itself a violation. Knowingly false reports made to harass someone
          may lead to action against the person who made them.
        </p>
      </ContentSection>

      <ContentSection heading="7. Moderation and enforcement">
        <p>When we receive a child safety report or find a possible violation ourselves, a moderator:</p>
        <ContentList
          items={[
            'Investigates the account and content involved, including the information saved with the report.',
            'Hides or removes harmful content straight away, before the investigation ends, where needed to protect a child.',
            'Restricts messaging or suspends the account temporarily while the case is reviewed.',
            'Terminates the account permanently for any zero-tolerance violation (section 3). We may also refuse future accounts from the same person.',
            'Blocks further contact between the people involved.',
            'Passes suspected crimes to the appropriate authorities (see section 12).',
            'Keeps the relevant evidence securely, where the law allows, so the authorities can use it.',
          ]}
        />
        <p>
          Before publication, Kolab automatically screens some text and images, including profile photos, bios, events and portfolio
          uploads, for unsafe content. This screening is a safeguard, not a guarantee. It does not catch everything, and it is not a
          dedicated CSAM detection system. Videos are not automatically screened. User reports remain essential.
        </p>
        <p>
          Account holders who face action are told the reason and how to appeal, unless telling them could put a child at risk or
          harm a police investigation. Moderation actions are logged.
        </p>
      </ContentSection>

      <ContentSection heading="8. Child safety incident response">
        <p>Kolab staff and moderators follow these steps for every child safety incident:</p>
        <ol className="list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed text-ink-soft marker:font-semibold marker:text-violet dark:text-white">
          <li><strong>Receive.</strong> A report comes in through the app or by email, or a moderator or the screening system flags something.</li>
          <li><strong>Assess.</strong> Judge how serious it is and whether a child is at risk now. Content that may be CSAM, or a planned meeting with a child, is the highest priority.</li>
          <li><strong>Restrict.</strong> Hide the content and restrict or suspend the accounts involved where needed to stop further harm.</li>
          <li><strong>Escalate.</strong> Send urgent incidents to Kolab’s designated child safety lead right away, without waiting for the normal review queue.</li>
          <li><strong>Preserve.</strong> Keep the relevant records, such as report details, account data and message history, under restricted access (see sections 9 and 11).</li>
          <li><strong>Notify authorities.</strong> Contact Nepal Police or the appropriate child protection authority when the law requires it, or when a child may be at risk.</li>
          <li><strong>Document and close.</strong> Record what happened, what we did, who was told and the final outcome, and review whether any safeguard needs to change.</li>
        </ol>
      </ContentSection>

      <ContentSection heading="9. Child sexual abuse material (CSAM)">
        <p>
          Uploading, sharing, storing, requesting, selling, linking to or distributing CSAM on Kolab is strictly prohibited. Under
          Nepalese law it is also a serious crime, and it may be a crime in other countries too. This includes AI-generated and
          drawn material that sexualises minors.
        </p>
        <Sub>How suspected CSAM is handled</Sub>
        <ContentList
          items={[
            'The content is taken out of public view and the uploading account is suspended straight away.',
            'Only staff who need to assess the material may view it. They look at it only as much as needed to decide on action.',
            'Staff must not download, copy, screenshot, forward or otherwise reproduce the material, except as the authorities direct or the law requires to preserve evidence.',
            'Records of the content and the account are kept securely under restricted access, and are not deleted while they may be needed for a police investigation.',
            'We report suspected CSAM to Nepal Police. We may also report it to recognised international hotlines, such as the NCMEC CyberTipline, where appropriate.',
            'The account is permanently terminated.',
          ]}
        />
        <p>
          If you come across CSAM on Kolab, do not save or share it, even to report it. Report it using the steps in section 6 and
          tell us where you saw it.
        </p>
      </ContentSection>

      <ContentSection heading="10. Prevention and awareness">
        <ContentList
          items={[
            'Community Guidelines: every user must accept Kolab’s Community Guidelines and Terms of Service, which ban this conduct, before using the platform, and again when they change.',
            'User education: these standards are public, are linked from the Kolab website footer, and are included in the app’s safety information.',
            'Staff training: anyone who moderates content is briefed on these standards, the incident response steps, and safe handling of suspected CSAM before handling reports.',
            'Moderation procedures: our moderation tools require a verified finding before action is taken, and every step is logged.',
            'Creators and businesses: campaign briefs and collaboration content must follow section 4.4 whenever a child appears in the content.',
            'Regular review: we review these standards at least once a year, and after any serious incident.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="11. Privacy and confidentiality">
        <ContentList
          items={[
            'Only staff who need child safety reports and evidence for their role can access them.',
            'Complaints are handled confidentially. A reporter’s identity is not shared with the reported account.',
            'Information about a child victim is shared only with those who need it to protect the child, or as the law requires.',
            'Evidence is kept only as long as needed to resolve the case, meet legal duties and support any police investigation, then deleted securely.',
            'We handle personal information under Nepal’s Individual Privacy Act, 2075 (2018) and our Privacy Policy.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="12. Cooperation with authorities">
        <p>Kolab cooperates with:</p>
        <ContentList
          items={[
            'Nepal Police, including its cybercrime and child protection units.',
            'Child protection bodies and organisations in Nepal, such as the National Child Rights Council and Child Helpline Nepal (1098).',
            'Courts and competent regulators in Nepal, under valid legal process.',
            'Recognised international child protection organisations and hotlines, where appropriate and lawful.',
          ]}
        />
        <p>
          We respond quickly to lawful requests for information about child safety cases. We share only what the request covers or
          the law allows. Kolab does not currently have formal reporting agreements with any of these organisations. We report
          through their public channels.
        </p>
      </ContentSection>

      <ContentSection heading="13. Child safety contact">
        <div className="rounded-2xl border border-ink/10 bg-white p-5 dark:border-white/10 dark:bg-ink-elevated">
          <dl className="grid gap-x-6 gap-y-2 text-[15px] sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold text-ink dark:text-white">Company</dt>
            <dd>Kolab Technologies Pvt. Ltd.</dd>
            <dt className="font-semibold text-ink dark:text-white">Platform</dt>
            <dd>Kolab</dd>
            <dt className="font-semibold text-ink dark:text-white">Website</dt>
            <dd><Ext href="https://kolab.com.np">https://kolab.com.np</Ext></dd>
            <dt className="font-semibold text-ink dark:text-white">Email</dt>
            <dd className="flex items-center gap-1.5"><Mail size={15} className="text-violet" /><Mailto /></dd>
            <dt className="font-semibold text-ink dark:text-white">Location</dt>
            <dd>Nepal</dd>
          </dl>
        </div>
        <p>
          Use this contact to report suspected child sexual abuse or exploitation, or any other child safety concern, on Kolab. It
          is also our contact point for app store and regulatory questions about these standards. Please put “Child safety report”
          in the subject line so your message is prioritised. For emergencies, contact Nepal Police (100) or Child Helpline Nepal
          (1098) first.
        </p>
      </ContentSection>

      <ContentSection heading="14. Changes to these standards">
        <p>
          We may update these standards when laws, app store policies, safety practices or how Kolab works change. The “Last updated”
          date at the top of this page shows when they last changed. Where a change affects users’ obligations, we will also update
          the Community Guidelines that users accept in the app.
        </p>
        <p className="text-sm">
          Effective date: {EFFECTIVE_DATE} · Last updated: {LAST_UPDATED}
        </p>
      </ContentSection>

      <ContentSection heading="Legal framework and references">
        <p>
          These standards are written with the following laws and policies in mind. They are not legal advice, and they do not
          replace any legal duty that applies to you.
        </p>
        <ContentList
          items={[
            'Act Relating to Children, 2075 (2018), Nepal: defines a child as under 18 and makes sexual abuse of children, including child pornography, an offence.',
            'Muluki Criminal Code, 2074 (2017), Nepal: sexual offences and offences against children.',
            'Human Trafficking and Transportation (Control) Act, 2064 (2007), Nepal.',
            'Electronic Transactions Act, 2063 (2008), Nepal: publication of illegal material in electronic form.',
            'Individual Privacy Act, 2075 (2018), Nepal.',
            'UN Convention on the Rights of the Child, and its Optional Protocol on the sale of children, child prostitution and child pornography (Nepal is a party to both).',
          ]}
        />
        <p>
          See also <Ext href="https://support.google.com/googleplay/android-developer/answer/14747720">Google Play’s Child Safety Standards policy</Ext>,{' '}
          <Ext href="https://developer.apple.com/app-store/review/guidelines/#user-generated-content">Apple App Store Review Guidelines 1.2 (User-Generated Content)</Ext>,{' '}
          the <Ext href="https://www.weprotect.org/">WeProtect Global Alliance</Ext>, and the{' '}
          <Ext href="https://report.cybertip.org/">NCMEC CyberTipline</Ext>. Read these standards alongside our{' '}
          <Link to="/community-guidelines" className="text-violet underline-offset-2 hover:underline">Community Guidelines</Link>,{' '}
          <Link to="/terms" className="text-violet underline-offset-2 hover:underline">Terms of Service</Link> and{' '}
          <Link to="/privacy" className="text-violet underline-offset-2 hover:underline">Privacy Policy</Link>.
        </p>
      </ContentSection>
    </ContentPageLayout>
  );
}
