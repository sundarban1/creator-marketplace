import { errorText } from '@/lib/api';
import { SupportChannels } from '@/components/SupportChannels';
import { router, useLocalSearchParams, useFocusEffect, useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { FontAwesome5 } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBusinessProfile } from '@/hooks/useBusinessProfile';
import { STALE } from '@/lib/queryClient';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AppModal } from '@/components/AppModal';
import { LoginMethodsCard } from '@/components/LoginMethodsCard';
import { TextInputWithLabel } from '@/components/TextInputWithLabel';
import { formatPhoneDisplay, isValidNepaliPhone, normalizePhoneForSubmit } from '@/utilities/phone';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/context/AuthContext';
import { usePlatformFlags } from '@/context/PlatformSettingsContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/components/Toast';
import { useAppColors, useIsDark } from '@/context/ThemeContext';
import { readableOnSurface } from '@/utilities/color';
import { businessService, type PaymentHistoryEntry } from '@/services/business';
import type { ApiSocialAccount } from '@/lib/api';
import { notificationService, type NotificationSettings } from '@/services/notifications';
import { authService } from '@/services/auth';
import { profileService, type BusinessProfile } from '@/services/profile';
import type { FacebookPageOption } from '@/services/creator';
import { COLORS, F, RADIUS, SCREEN_GUTTER, SHADOW, SPACING } from '@/utilities/constants';
import { MaxWidthContainer } from '@/components/MaxWidthContainer';
import { SupportAttachmentPicker } from '@/components/SupportAttachmentPicker';
import { BackButton } from '@/components/BackButton';
import { supportService } from '@/services/support';
import { pickAndUpload } from '@/utilities/uploadImage';
import { useCategories } from '@/hooks/useCategories';
import { usePlatforms } from '@/hooks/usePlatforms';
import { useGoogleAccessToken } from '@/hooks/useGoogleAccessToken';
import { useFacebookAccessToken } from '@/hooks/useFacebookAccessToken';
import {
  enableBiometricLogin,
  disableBiometricLogin,
  getBiometricLabel,
  isBiometricAvailable,
  isBiometricLoginEnabled,
  type BiometricLabel,
} from '@/services/biometric';
import { FieldError } from '@/components/FieldError';

type ColorsType = typeof COLORS;
const ColorCtx = createContext<ColorsType>(COLORS);


// The business's own industries (`categories`). 5, matching
// business-onboarding.tsx's MAX_INDUSTRIES and (business)/edit-categories.tsx's
// MAX — all three edit the same field, and this screen used to cap at 3, so a
// business with 4-5 industries set elsewhere couldn't add any here.
const MAX_BIZ_CATEGORIES = 5;

const BUDGET_RANGES = ['Under NPR 5,000', 'NPR 5,000–15,000', 'NPR 15,000–50,000', 'NPR 50,000+'];

// ── Social Accounts (Connect Accounts) — mirrors (creator)/settings.tsx's section
// of the same name; see that file for the OAuth flow details/comments.
const CONNECTABLE_SOCIAL_PLATFORMS: { id: string; label: string; iconName: string; color: string; followersLabel: string }[] = [
  { id: 'tiktok',    label: 'TikTok',     iconName: 'tiktok',    color: '#010101', followersLabel: 'Followers' },
  { id: 'facebook',  label: 'Facebook',   iconName: 'facebook',  color: '#1877F2', followersLabel: 'Followers' },
  { id: 'instagram', label: 'Instagram',  iconName: 'instagram', color: '#E1306C', followersLabel: 'Followers' },
  { id: 'youtube',   label: 'YouTube',    iconName: 'youtube',   color: '#FF0000', followersLabel: 'Subscribers' },
];
const PLATFORM_CONFIG: Record<string, { id: string; label: string; iconName: string; color: string; followersLabel: string }> =
  Object.fromEntries(CONNECTABLE_SOCIAL_PLATFORMS.map((p) => [p.id, p]));

function fmtCount(n: string): string {
  const v = parseInt(n, 10);
  if (isNaN(v)) return n;
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1) + 'M';
  if (v >= 1_000) return (v / 1_000).toFixed(1) + 'K';
  return v.toString();
}

const MOCK_SAVED_CREATORS = [
  { id: 's1', name: 'Sarah Johnson',  handle: '@sarahjcreates',  followers: '28.4K', category: 'Lifestyle', avatar: 'SJ', avatarBg: '#EDE9FE', avatarColor: '#4F46E5', notes: '' },
  { id: 's2', name: 'James Liu',      handle: '@jamesliu_nz',    followers: '63.2K', category: 'Tech',      avatar: 'JL', avatarBg: '#FFF7ED', avatarColor: '#D97706', notes: 'Great engagement rate' },
  { id: 's3', name: 'Priya Patel',    handle: '@priyalifestyle', followers: '14.9K', category: 'Fashion',   avatar: 'PP', avatarBg: '#FEE2E2', avatarColor: '#DC2626', notes: '' },
];

const LANGUAGE_OPTIONS = [
  { label: 'English', native: 'English', flag: '🇬🇧', desc: 'Default app language' },
  { label: 'Nepali',  native: 'नेपाली',  flag: '🇳🇵', desc: 'स्थानीय भाषा समर्थन' },
];

// ── Helper components ─────────────────────────────────────────────────────────

function SectionHeader({ title }: { title: string }) {
  const C = useContext(ColorCtx);
  return <Text style={[styles.sectionHeader, { color: C.textSecondary }]}>{title.toUpperCase()}</Text>;
}

function Card({ children }: { children: React.ReactNode }) {
  const C = useContext(ColorCtx);
  return <View style={[styles.card, { backgroundColor: C.surface }]}>{children}</View>;
}

function HintCard({ children }: { children: React.ReactNode }) {
  const C = useContext(ColorCtx);
  return <View style={[styles.hintCard, { backgroundColor: C.primaryLight }]}>{children}</View>;
}

type SwitchRowProps = { label: string; faIcon?: string; faIconColor?: string; iconNode?: ReactNode; sub?: string; value: boolean; onChange: () => void; isLast?: boolean; disabled?: boolean };
function SwitchRow({ label, faIcon, faIconColor, iconNode, sub, value, onChange, isLast = false, disabled = false }: SwitchRowProps) {
  const C = useContext(ColorCtx);
  const iColor = faIconColor ?? C.brinjal1;
  return (
    <View style={[styles.row, !isLast && { borderBottomWidth: 1, borderBottomColor: C.border }, disabled && { opacity: 0.55 }]}>
      {iconNode ? (
        <View style={styles.rowIconNode}>{iconNode}</View>
      ) : faIcon ? (
        <View
          style={[
            styles.navIonIconWrap,
            {
              backgroundColor: iColor + '18', shadowColor: iColor,
              shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
            },
          ]}
        >
          <FontAwesome5 name={faIcon} size={16} color={iColor} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowLabel, { color: C.text }]}>{label}</Text>
        {sub ? <Text style={[styles.rowSub, { color: C.textSecondary }]}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        // ON = solid dark green, white thumb (matches the business theme).
        trackColor={{ false: C.border, true: '#15803D' }}
        thumbColor={value ? '#FFFFFF' : '#ccc'}
        ios_backgroundColor={C.border}
      />
    </View>
  );
}

type NavRowProps = { ionIcon?: keyof typeof FontAwesome5.glyphMap; faIcon?: string; ionIconColor?: string; label: string; sub?: string; value?: string; badge?: string; onPress: () => void; danger?: boolean; isLast?: boolean };
function NavRow({ ionIcon, faIcon, ionIconColor, label, sub, value, badge, onPress, danger = false, isLast = false }: NavRowProps) {
  const C = useContext(ColorCtx);
  const iColor = ionIconColor ?? C.brinjal1;
  const rowIconColor = danger ? C.error : iColor;
  return (
    <Pressable style={[styles.row, !isLast && { borderBottomWidth: 1, borderBottomColor: C.border }]} onPress={onPress}>
      {ionIcon ? (
        <View
          style={[
            styles.navIonIconWrap,
            {
              backgroundColor: rowIconColor + '18', shadowColor: rowIconColor,
              shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
            },
          ]}
        >
          <FontAwesome5 name={ionIcon} size={18} color={rowIconColor} />
        </View>
      ) : faIcon ? (
        <View
          style={[
            styles.navIonIconWrap,
            {
              backgroundColor: rowIconColor + '18', shadowColor: rowIconColor,
              shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
            },
          ]}
        >
          <FontAwesome5 name={faIcon} size={16} color={rowIconColor} />
        </View>
      ) : null}
      <View style={sub ? styles.navTextColWithSub : styles.navTextCol}>
        <Text style={[styles.rowLabel, { color: danger ? C.error : C.text }]}>{label}</Text>
        {sub ? <Text style={[styles.rowSub, { color: C.textSecondary }]}>{sub}</Text> : null}
      </View>
      <View style={styles.navRight}>
        {value ? <Text style={[styles.navValue, { color: C.textSecondary }]}>{value}</Text> : null}
        {badge ? (
          <View style={[styles.soonBadge, { backgroundColor: C.primaryLight }]}>
            <Text style={[styles.badgeText, { color: C.brinjal1 }]}>{badge}</Text>
          </View>
        ) : null}
        <Text style={[styles.navArrow, { color: C.textSecondary }]}>›</Text>
      </View>
    </Pressable>
  );
}

type ChipGroupProps = { options: string[]; selected: string[]; onToggle: (v: string) => void };
function ChipGroup({ options, selected, onToggle }: ChipGroupProps) {
  const C = useContext(ColorCtx);
  return (
    <View style={styles.chipGroup}>
      {options.map((opt) => {
        const active = selected.includes(opt);
        return (
          <Pressable
            key={opt}
            style={[styles.chip, { borderColor: active ? C.brinjal1 : C.border, backgroundColor: active ? C.primaryLight : C.surface }]}
            onPress={() => onToggle(opt)}>
            <Text style={[styles.chipText, { color: active ? C.brinjal1 : C.text, fontWeight: active ? '700' : '500' }]}>{opt}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function BusinessSettingsScreen() {
  const { user, forceLogout, updateUser } = useAuth();
  const { isDark, toggleDark } = useIsDark();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const C: ColorsType = useAppColors();
  const toast = useToast();
  const { language, setLanguage, t } = useLanguage();
  const { flags, refetch: refetchPlatformFlags } = usePlatformFlags();
  // Platform flags (e.g. the admin's Social Accounts switch) are only fetched
  // once at app launch — re-pull on focus so an admin-side change is picked
  // up without requiring an app restart, same as the money fields elsewhere.
  useFocusEffect(useCallback(() => { void refetchPlatformFlags(); }, [refetchPlatformFlags]));
  const { categories: businessCategoryOptions } = useCategories('BUSINESS');
  // `strict` — provider roles only, no BOTH-scope industry rows. This feeds
  // defaultCreatorCategories, whose one consumer passes it to
  // getRecommendedCreators({ category }); creators only ever carry
  // CREATOR-scope categories, so an industry row here matches nobody. Must
  // stay in step with business-onboarding.tsx's interests step.
  const { categories: creatorCategoryOptions } = useCategories('CREATOR', true);
  const { platforms: platformOptions } = usePlatforms();

  const langLabelToCode = (label: string): 'en' | 'ne' => label === 'Nepali' ? 'ne' : 'en';
  const langCodeToLabel = (code: string): string => code === 'ne' ? 'Nepali' : 'English';
  const [selectedLang, setSelectedLang] = useState(() => langCodeToLabel(language));

  const [subPage, setSubPage] = useState<string | null>(null);
  const navigation = useNavigation();

  // ── Accordion (support sub-pages) ──
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  function toggleExpand(id: string) {
    setExpandedItems((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  }
  useEffect(() => { setExpandedItems(new Set()); }, [subPage]);

  const scrollRef = useRef<ScrollView>(null);
  const bottomFieldFocusedRef = useRef(false);

  // Several sub-pages (Contact Support, Report Issue, Change Password) stack a
  // textarea/field right above their submit button — Android's adjustResize
  // shrinks the window when the keyboard opens but never auto-scrolls a
  // mid-form field into the new viewport, so without this it ends up hidden
  // behind the keyboard. keyboardDidShow (rather than the input's onFocus)
  // fires after that resize has actually happened, so scrollToEnd lands
  // correctly against the shrunk viewport.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      if (bottomFieldFocusedRef.current) scrollRef.current?.scrollToEnd({ animated: true });
    });
    return () => sub.remove();
  }, []);

  // ── Section 1: Business Profile ──
  const [bizName, setBizName] = useState(user?.name ?? '');
  const [bizCategory, setBizCategory] = useState<string[]>([]);
  const [bizDescription, setBizDescription] = useState('');
  const [website, setWebsite] = useState('');
  const [location, setLocation] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState(user?.email ?? '');
  const [contactPhone, setContactPhone] = useState('');

  // ── Section 2: Account ──
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwSubmitted, setPwSubmitted] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);

  // Biometric login toggle
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [biometricLabel, setBiometricLabelState] = useState<BiometricLabel>('Biometrics');
  const [biometricEnabled, setBiometricEnabledState] = useState(false);

  useEffect(() => {
    isBiometricAvailable().then(setBiometricSupported);
    getBiometricLabel().then(setBiometricLabelState);
    setBiometricEnabledState(isBiometricLoginEnabled());
  }, []);

  async function handleToggleBiometric() {
    if (biometricEnabled) {
      // Revokes the device credential and clears the local key — never signs
      // the current session out.
      await disableBiometricLogin();
      setBiometricEnabledState(false);
      return;
    }
    if (!biometricSupported) {
      toast.error(t('businessSettings.biometricNotAvailable'));
      return;
    }
    const result = await enableBiometricLogin(t('biometricEnroll.confirmPrompt', { label: biometricLabel }));
    if (result.success) {
      setBiometricEnabledState(true);
      return;
    }
    if (result.reason !== 'cancelled') {
      toast.error(result.reason === 'network' ? t('businessSettings.biometricEnableNetworkFailed') : t('businessSettings.biometricEnableFailed'));
    }
  }

  // ── Phone verification ──
  type PhoneVerifyStage = 'idle' | 'enter-phone' | 'enter-otp' | 'verified';
  const [phoneStage,     setPhoneStage]     = useState<PhoneVerifyStage>(user?.isPhoneVerified ? 'verified' : 'idle');
  const [phoneInput,     setPhoneInput]     = useState('');
  const [phoneOtp,       setPhoneOtp]       = useState('');
  const [phoneLoading,   setPhoneLoading]   = useState(false);
  const [phoneError,     setPhoneError]     = useState('');
  const [verifiedPhone,  setVerifiedPhone]  = useState(user?.phone ? formatPhoneDisplay(user.phone) : '');

  // ── Email verification (mirrors phone above) — for accounts that signed up
  // via phone and still hold a placeholder email. The email itself was
  // already collected during onboarding, so 'idle' skips straight to sending
  // the OTP instead of asking the user to type the address again ──
  type EmailVerifyStage = 'idle' | 'enter-email' | 'enter-otp' | 'verified';
  const [emailStage,     setEmailStage]     = useState<EmailVerifyStage>(user?.isEmailVerified ? 'verified' : 'idle');
  const [emailInput,     setEmailInput]     = useState(user?.email ?? '');
  const [emailOtp,       setEmailOtp]       = useState('');
  const [emailLoading,   setEmailLoading]   = useState(false);
  const [emailError,     setEmailError]     = useState('');
  const [verifiedEmail,  setVerifiedEmail]  = useState(user?.email ?? '');

  useEffect(() => {
    if (user?.email) setEmailInput(user.email);
  }, [user?.email]);

  // ── Section 3: Notifications ──
  const [pushNotifEnabled, setPushNotifEnabled] = useState(true);
  const [emailNotifEnabled, setEmailNotifEnabled] = useState(true);
  const [marketingEmailsEnabled, setMarketingEmailsEnabled] = useState(true);
  const [marketingSmsEnabled, setMarketingSmsEnabled] = useState(true);

  // ── Section 4: Payment ──
  const [paymentHistory, setPaymentHistory] = useState<PaymentHistoryEntry[]>([]);
  const [paymentHistoryLoading, setPaymentHistoryLoading] = useState(true);

  // ── Section 5: Campaign Preferences ──
  const [prefPlatforms, setPrefPlatforms] = useState(['Instagram', 'TikTok']);
  const [prefCreatorCats, setPrefCreatorCats] = useState(['Food', 'Fashion']);
  const [prefBudget, setPrefBudget] = useState('NPR 5,000–15,000');

  // ── Section 6: Saved Creators ──
  const [savedCreators, setSavedCreators] = useState(MOCK_SAVED_CREATORS);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');

  // ── Section 8: Verification ──
  type DocStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
  const [isBizVerified, setIsBizVerified] = useState(false);
  const [panDocStatus, setPanDocStatus] = useState<DocStatus>('NONE');
  const [companyRegDocStatus, setCompanyRegDocStatus] = useState<DocStatus>('NONE');
  const [identityDocStatus, setIdentityDocStatus] = useState<DocStatus>('NONE');
  const [identityUploading, setIdentityUploading] = useState(false);
  // Drives which documents the Verification section asks for — an INDIVIDUAL
  // has no PAN registration or company registration to give (spec §15).
  const [representingType, setRepresentingType] = useState<'ORGANIZATION' | 'INDIVIDUAL' | null>(null);
  const [serverVerificationStatus, setServerVerificationStatus] = useState<'NOT_VERIFIED' | 'PENDING' | 'VERIFIED'>('NOT_VERIFIED');
  const [panUploading, setPanUploading] = useState(false);
  const [companyRegUploading, setCompanyRegUploading] = useState(false);
  const [rejectReason, setRejectReason] = useState<string | null>(null);

  // Social accounts state (API-driven) — mirrors (creator)/settings.tsx
  type SocialAccount = { id: string; platform: string; profileUrl: string; followers: number; connectedViaOAuth?: boolean; followersSyncedAt?: string | null };
  const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);
  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(null);
  const [pagePicker, setPagePicker] = useState<{ mode: 'facebook' | 'instagram'; accessToken: string; pages: FacebookPageOption[] } | null>(null);
  const youtubeAuth = useGoogleAccessToken(['https://www.googleapis.com/auth/youtube.readonly']);
  const facebookPagesAuth = useFacebookAccessToken(['pages_show_list', 'pages_read_engagement', 'instagram_basic']);

  // Derived server-side (businessVerificationStatus) so this screen, the
  // profile badge and any other surface can't disagree — and so the
  // INDIVIDUAL-vs-ORGANIZATION document rule lives in exactly one place.
  // `isBizVerified` (the admin-toggled flag) still wins outright.
  const verificationStatus: 'verified' | 'under_review' | 'not_verified' =
    isBizVerified || serverVerificationStatus === 'VERIFIED' ? 'verified'
    : serverVerificationStatus === 'PENDING' ? 'under_review'
    : 'not_verified';

  const isIndividualTaker = representingType === 'INDIVIDUAL';

  async function handleUploadIdentity() {
    setIdentityUploading(true);
    try {
      const result = await pickAndUpload('business-identity');
      if (result) {
        setIdentityDocStatus(result.status ?? 'PENDING');
        setServerVerificationStatus('PENDING');
        showToast(t('businessSettings.uploadSuccessToast'));
      }
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.uploadFailedToast')));
    } finally {
      setIdentityUploading(false);
    }
  }

  async function handleUploadPan() {
    setPanUploading(true);
    try {
      const result = await pickAndUpload('business-pan');
      if (result) {
        setPanDocStatus(result.status ?? 'PENDING');
        showToast(t('businessSettings.uploadSuccessToast'));
      }
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.uploadFailedToast')));
    } finally {
      setPanUploading(false);
    }
  }

  async function handleUploadCompanyReg() {
    setCompanyRegUploading(true);
    try {
      const result = await pickAndUpload('business-company-reg');
      if (result) {
        setCompanyRegDocStatus(result.status ?? 'PENDING');
        showToast(t('businessSettings.uploadSuccessToast'));
      }
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.uploadFailedToast')));
    } finally {
      setCompanyRegUploading(false);
    }
  }

  // ── Social Accounts connect handlers — mirrors (creator)/settings.tsx ──

  function handleConnectYoutube() {
    setConnectingPlatform('youtube');
    youtubeAuth.prompt((accessToken, refreshToken, expiresIn, clientPlatform) => {
      businessService.connectYoutubeAccount(accessToken, refreshToken, expiresIn, clientPlatform)
        .then((account) => {
          setSocialAccounts((prev) => {
            const without = prev.filter((a) => a.platform !== 'youtube');
            return [...without, { id: account.id, platform: account.platform, profileUrl: account.profileUrl, followers: account.followers, connectedViaOAuth: account.connectedViaOAuth, followersSyncedAt: account.followersSyncedAt }];
          });
          showToast(t('businessSettings.socialAddedToast'));
        })
        .catch((e) => toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed')))
        .finally(() => setConnectingPlatform(null));
    });
  }

  useEffect(() => {
    if (youtubeAuth.error) {
      toast.error(youtubeAuth.error);
      setConnectingPlatform(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeAuth.error]);

  // User backed out of the Google auth tab without completing it — no error, no
  // onSuccess, so this is the only signal that tells the button to stop spinning.
  useEffect(() => {
    if (youtubeAuth.dismissed) setConnectingPlatform(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeAuth.dismissed]);

  async function handleConnectTiktok() {
    setConnectingPlatform('tiktok');
    try {
      const url = await businessService.getTiktokAuthorizeUrl();
      const result = await WebBrowser.openAuthSessionAsync(url, 'kolab://tiktok-callback', { preferEphemeralSession: true });
      if (result.type === 'success' && result.url) {
        const parsed = new URL(result.url);
        const success = parsed.searchParams.get('success') === 'true';
        if (success) {
          const accounts = await businessService.getSocialAccounts();
          setSocialAccounts(accounts);
          showToast(t('businessSettings.socialAddedToast'));
        } else {
          const error = parsed.searchParams.get('error') ?? t('businessSettings.socialSaveFailed');
          toast.error(error);
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
    } finally {
      setConnectingPlatform(null);
    }
  }

  function handleConnectFacebook() {
    setConnectingPlatform('facebook');
    facebookPagesAuth.prompt(async (accessToken) => {
      try {
        const pages = await businessService.getFacebookPages(accessToken);
        if (pages.length === 0) {
          toast.error(t('businessSettings.noFacebookPages'));
          setConnectingPlatform(null);
          return;
        }
        if (pages.length === 1) {
          await finishFacebookConnect(accessToken, pages[0].id);
          return;
        }
        setPagePicker({ mode: 'facebook', accessToken, pages });
        setConnectingPlatform(null);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
        setConnectingPlatform(null);
      }
    });
  }

  function handleConnectInstagram() {
    setConnectingPlatform('instagram');
    facebookPagesAuth.prompt(async (accessToken) => {
      try {
        const pages = (await businessService.getFacebookPages(accessToken)).filter((p) => p.hasInstagram);
        if (pages.length === 0) {
          toast.error(t('businessSettings.noInstagramPages'));
          setConnectingPlatform(null);
          return;
        }
        if (pages.length === 1) {
          await finishInstagramConnect(accessToken, pages[0].id);
          return;
        }
        setPagePicker({ mode: 'instagram', accessToken, pages });
        setConnectingPlatform(null);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
        setConnectingPlatform(null);
      }
    });
  }

  async function handleConnectInstagramDirect() {
    setConnectingPlatform('instagram');
    try {
      const url = await businessService.getInstagramLoginAuthorizeUrl();
      const result = await WebBrowser.openAuthSessionAsync(url, 'kolab://instagram-login-callback', { preferEphemeralSession: true });
      if (result.type === 'success' && result.url) {
        const parsed = new URL(result.url);
        const success = parsed.searchParams.get('success') === 'true';
        if (success) {
          const accounts = await businessService.getSocialAccounts();
          setSocialAccounts(accounts);
          showToast(t('businessSettings.socialAddedToast'));
        } else {
          const error = parsed.searchParams.get('error') ?? t('businessSettings.socialSaveFailed');
          toast.error(error);
        }
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
    } finally {
      setConnectingPlatform(null);
    }
  }

  useEffect(() => {
    if (facebookPagesAuth.error) {
      toast.error(facebookPagesAuth.error);
      setConnectingPlatform(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facebookPagesAuth.error]);

  // User backed out of the Facebook auth tab without completing it — no error, no
  // onSuccess, so this is the only signal that tells the button to stop spinning.
  useEffect(() => {
    if (facebookPagesAuth.dismissed) setConnectingPlatform(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facebookPagesAuth.dismissed]);

  async function finishFacebookConnect(accessToken: string, pageId: string) {
    setConnectingPlatform('facebook');
    try {
      const account = await businessService.connectFacebookPage(accessToken, pageId);
      setSocialAccounts((prev) => {
        const without = prev.filter((a) => a.platform !== 'facebook');
        return [...without, { id: account.id, platform: account.platform, profileUrl: account.profileUrl, followers: account.followers, connectedViaOAuth: account.connectedViaOAuth }];
      });
      showToast(t('businessSettings.socialAddedToast'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
    } finally {
      setConnectingPlatform(null);
      setPagePicker(null);
    }
  }

  async function finishInstagramConnect(accessToken: string, pageId: string) {
    setConnectingPlatform('instagram');
    try {
      const account = await businessService.connectInstagramAccount(accessToken, pageId);
      setSocialAccounts((prev) => {
        const without = prev.filter((a) => a.platform !== 'instagram');
        return [...without, { id: account.id, platform: account.platform, profileUrl: account.profileUrl, followers: account.followers, connectedViaOAuth: account.connectedViaOAuth }];
      });
      showToast(t('businessSettings.socialAddedToast'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('businessSettings.socialSaveFailed'));
    } finally {
      setConnectingPlatform(null);
      setPagePicker(null);
    }
  }

  function deleteSocialAccount(acct: SocialAccount) {
    const cfg = PLATFORM_CONFIG[acct.platform];
    setAppModal({
      visible: true, type: 'danger',
      title: t('businessSettings.removeAccountTitle', { platform: cfg?.label ?? acct.platform }),
      body: t('businessSettings.removeAccountBody'),
      confirmLabel: t('common.remove'),
      warning: undefined,
      onConfirm: async () => {
        closeAppModal();
        try {
          await businessService.deleteSocialAccount(acct.id);
          setSocialAccounts((prev) => prev.filter((a) => a.id !== acct.id));
          showToast(t('businessSettings.socialRemovedToast'));
        } catch (e) { toast.error(errorText(e, t('businessSettings.socialRemoveFailed'))); }
      },
    });
  }

  // ── Section 9: Privacy ──
  const [showProfilePublic, setShowProfilePublic] = useState(true);
  const [hideContactDetails, setHideContactDetails] = useState(false);
  const [hideSocialLinksPriv, setHideSocialLinksPriv] = useState(false);

  // ── Confirmation modal ──
  const [appModal, setAppModal] = useState({ visible: false, title: '', body: '', confirmLabel: '', type: 'danger' as 'danger' | 'warning', warning: undefined as string | undefined, onConfirm: () => {} });
  function closeAppModal() { setAppModal((m) => ({ ...m, visible: false })); }

  // Cache-first (see queryClient.ts). businessProfileQuery is the SAME
  // ['profile','business'] cache home/profile-tab/edit screens already warm.
  // Each field below stays local component state, seeded ONCE — this screen
  // mutates them in place afterward (doc upload, preference toggles,
  // verification), so it can't just read straight from the query on every
  // render without clobbering in-progress edits with a stale background
  // refetch. Privacy toggles (getMyProfile) hit the same /api/business/profile
  // endpoint but return a narrower, differently-typed slice of it, so they're
  // kept as their own query rather than force-merged into BusinessProfile.
  const businessProfileQuery = useBusinessProfile();
  const privacySettingsQuery = useQuery({
    queryKey: ['business', 'privacySettings'],
    queryFn: () => businessService.getMyProfile(),
    staleTime: STALE.profile,
  });
  const notifSettingsQuery = useQuery({
    queryKey: ['notificationSettings'],
    queryFn: () => notificationService.getSettings(),
    staleTime: STALE.profile,
  });
  const socialAccountsQuery = useQuery({
    queryKey: ['business', 'socialAccounts'],
    queryFn: () => businessService.getSocialAccounts(),
    staleTime: STALE.profile,
  });
  const paymentHistoryQuery = useQuery({
    queryKey: ['business', 'paymentHistory'],
    queryFn: () => businessService.getPaymentHistory(),
    staleTime: STALE.profile,
  });

  const seededPrivacyRef = useRef(false);
  function seedFromPrivacySettings(p: { showPublicProfile: boolean; hideContactDetails: boolean; allowDirectMessages: boolean; hideSocialLinks: boolean }) {
    setShowProfilePublic(p.showPublicProfile);
    setHideContactDetails(p.hideContactDetails);
    setHideSocialLinksPriv(p.hideSocialLinks);
  }
  useEffect(() => {
    if (seededPrivacyRef.current || !privacySettingsQuery.data) return;
    seededPrivacyRef.current = true;
    seedFromPrivacySettings(privacySettingsQuery.data);
  }, [privacySettingsQuery.data]);

  const seededNotifRef = useRef(false);
  function seedFromNotifSettings(s: NotificationSettings) {
    setPushNotifEnabled(s.pushNotificationsEnabled);
    setEmailNotifEnabled(s.emailNotificationsEnabled);
    setMarketingEmailsEnabled(s.marketingEmailsEnabled ?? true);
    setMarketingSmsEnabled(s.marketingSmsEnabled ?? true);
  }
  useEffect(() => {
    if (seededNotifRef.current || !notifSettingsQuery.data) return;
    seededNotifRef.current = true;
    seedFromNotifSettings(notifSettingsQuery.data);
  }, [notifSettingsQuery.data]);

  const seededSocialRef = useRef(false);
  function seedFromSocialAccounts(accounts: ApiSocialAccount[]) {
    setSocialAccounts(accounts.map((a) => ({ id: a.id, platform: a.platform, profileUrl: a.profileUrl, followers: a.followers, connectedViaOAuth: a.connectedViaOAuth, followersSyncedAt: a.followersSyncedAt })));
  }
  useEffect(() => {
    if (seededSocialRef.current || !socialAccountsQuery.data) return;
    seededSocialRef.current = true;
    seedFromSocialAccounts(socialAccountsQuery.data);
  }, [socialAccountsQuery.data]);

  const seededProfileRef = useRef(false);
  function seedFromBusinessProfile(p: BusinessProfile) {
    setIsBizVerified(p.isVerified);
    setPanDocStatus(p.panDocStatus);
    setCompanyRegDocStatus(p.companyRegDocStatus);
    setIdentityDocStatus(p.identityDocStatus);
    setRepresentingType(p.representingType);
    setServerVerificationStatus(p.verificationStatus);
    setRejectReason(p.verificationRejectReason);
    if (p.defaultPlatforms?.length)         setPrefPlatforms(p.defaultPlatforms);
    if (p.defaultCreatorCategories?.length)  setPrefCreatorCats(p.defaultCreatorCategories);
    if (p.defaultBudgetRange)               setPrefBudget(p.defaultBudgetRange);
  }
  useEffect(() => {
    if (seededProfileRef.current || !businessProfileQuery.data) return;
    seededProfileRef.current = true;
    seedFromBusinessProfile(businessProfileQuery.data);
  }, [businessProfileQuery.data]);

  const seededPaymentHistoryRef = useRef(false);
  function seedFromPaymentHistory(entries: PaymentHistoryEntry[] | null) {
    if (entries) setPaymentHistory(entries);
    setPaymentHistoryLoading(false);
  }
  useEffect(() => {
    if (seededPaymentHistoryRef.current || (!paymentHistoryQuery.data && !paymentHistoryQuery.isError)) return;
    seededPaymentHistoryRef.current = true;
    seedFromPaymentHistory(paymentHistoryQuery.data ?? null);
  }, [paymentHistoryQuery.data, paymentHistoryQuery.isError]);


  // ── Support forms ──
  const [supportTopic, setSupportTopic] = useState('');
  const [supportMsg, setSupportMsg] = useState('');
  const [supportAttachments, setSupportAttachments] = useState<string[]>([]);
  const [reportType, setReportType] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [reportAttachments, setReportAttachments] = useState<string[]>([]);

  function showToast(msg: string) { toast.success(msg); }

  // ── Helpers ──

  // Toggles a chip/checkbox array locally and persists the resulting array to the
  // business profile — used for auto-saved preference sections (campaign prefs, payment methods).
  async function toggleAndSave(
    arr: string[], setArr: (v: string[]) => void, val: string,
    save: (next: string[]) => Promise<void>,
  ) {
    const next = arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];
    setArr(next);
    try { await save(next); } catch (e) { toast.error(errorText(e, t('businessSettings.prefSaveFailed'))); }
  }

  function toggleBizCategory(val: string) {
    setBizCategory((prev) => {
      if (prev.includes(val)) return prev.filter((x) => x !== val);
      if (prev.length >= MAX_BIZ_CATEGORIES) return prev;
      return [...prev, val];
    });
  }

  function handleSaveProfile() {
    showToast(t('businessSettings.profileSavedToast'));
  }

  function handleChangePassword() {
    setPwSubmitted(true);
    if (newPw.length >= 8 && newPw === confirmPw) {
      setNewPw(''); setConfirmPw(''); setPwSubmitted(false);
      showToast(t('settings.passwordChanged'));
      setShowChangePassword(false);
    }
  }

  function closeChangePassword() {
    setShowChangePassword(false);
    setNewPw(''); setConfirmPw(''); setPwSubmitted(false);
  }

  function handleDeactivateAccount() {
    setAppModal({
      visible: true, type: 'warning',
      title: t('businessSettings.deactivateTitle'),
      body: t('businessSettings.deactivateMsg'),
      confirmLabel: t('businessSettings.deactivateConfirmBtn'),
      warning: undefined,
      onConfirm: async () => {
        closeAppModal();
        try { await authService.deactivateAccount(); await forceLogout(); }
        catch (e) { toast.error(errorText(e, t('businessSettings.deactivateFailed'))); }
      },
    });
  }

  function handleDeleteAccount() {
    setAppModal({
      visible: true, type: 'danger',
      title: t('businessSettings.deleteTitle'),
      body: t('businessSettings.deleteMsg'),
      confirmLabel: t('businessSettings.deleteConfirmBtn'),
      warning: 'This permanently deletes your account and all data. This action cannot be undone.',
      onConfirm: async () => {
        closeAppModal();
        try { await authService.deleteAccount(); await forceLogout(); }
        catch (e) { toast.error(errorText(e, t('businessSettings.deleteFailed'))); }
      },
    });
  }

  async function handleSendPhoneOtp() {
    setPhoneError('');
    if (!isValidNepaliPhone(phoneInput)) {
      setPhoneError(t('settings.phoneInvalid'));
      return;
    }
    setPhoneLoading(true);
    try {
      await authService.requestPhoneOtp(normalizePhoneForSubmit(phoneInput));
      setPhoneStage('enter-otp');
      setPhoneOtp('');
    } catch (e: any) {
      setPhoneError(e.message ?? t('settings.phoneOtpFailed'));
    } finally {
      setPhoneLoading(false);
    }
  }

  function isValidEmailAddress(v: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
  }

  async function handleSendEmailOtp() {
    setEmailError('');
    if (!isValidEmailAddress(emailInput)) {
      setEmailError(t('auth.login.emailInvalid'));
      return;
    }
    setEmailLoading(true);
    try {
      await authService.requestEmailOtp(emailInput.trim());
      setEmailStage('enter-otp');
      setEmailOtp('');
    } catch (e: any) {
      setEmailError(e.message ?? t('businessSettings.emailOtpFailed'));
    } finally {
      setEmailLoading(false);
    }
  }

  async function handleVerifyEmailOtp() {
    setEmailError('');
    if (emailOtp.length !== 6) {
      setEmailError(t('settings.phoneOtpLength'));
      return;
    }
    setEmailLoading(true);
    try {
      await authService.verifyEmailOtp(emailInput.trim(), emailOtp);
      setVerifiedEmail(emailInput.trim());
      setEmailStage('verified');
      updateUser({ email: emailInput.trim() });
      toast.success(t('businessSettings.emailVerifiedToast'));
    } catch (e: any) {
      setEmailError(e.message ?? t('settings.phoneOtpFailed'));
    } finally {
      setEmailLoading(false);
    }
  }

  async function handleVerifyPhoneOtp() {
    setPhoneError('');
    if (phoneOtp.length !== 6) {
      setPhoneError(t('settings.phoneOtpLength'));
      return;
    }
    setPhoneLoading(true);
    try {
      await authService.verifyPhoneOtp(normalizePhoneForSubmit(phoneInput), phoneOtp);
      setVerifiedPhone(normalizePhoneForSubmit(phoneInput));
      setPhoneStage('verified');
    } catch (e: any) {
      setPhoneError(e.message ?? t('settings.phoneVerifyFailed'));
    } finally {
      setPhoneLoading(false);
    }
  }

  function removeCreator(id: string) {
    setAppModal({
      visible: true, type: 'danger',
      title: t('businessSettings.removeCreatorTitle'),
      body: t('businessSettings.removeCreatorMsg'),
      confirmLabel: t('common.remove'),
      warning: undefined,
      onConfirm: () => { closeAppModal(); setSavedCreators((p) => p.filter((c) => c.id !== id)); },
    });
  }

  function saveNote(id: string) {
    setSavedCreators((p) => p.map((c) => c.id === id ? { ...c, notes: noteText } : c));
    setEditingNoteId(null);
    setNoteText('');
    showToast(t('businessSettings.noteSavedToast'));
  }

  async function handleSupportSubmit() {
    if (!supportMsg.trim()) return;
    try {
      await supportService.contact(supportTopic || 'General', supportMsg, supportAttachments);
      setSupportTopic(''); setSupportMsg(''); setSupportAttachments([]);
      showToast(t('businessSettings.supportSentToast'));
      setSubPage(null);
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.supportSendFailed')));
    }
  }

  async function handleReportSubmit() {
    if (!reportDesc.trim()) return;
    try {
      await supportService.report(reportType || 'Other', reportDesc, reportAttachments);
      setReportType(''); setReportDesc(''); setReportAttachments([]);
      showToast(t('businessSettings.reportSentToast'));
      setSubPage(null);
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.reportSendFailed')));
    }
  }

  function handleBack() {
    if (subPage) setSubPage(null);
    else if (router.canGoBack()) router.back();
    else router.replace('/(business)/(tabs)' as never);
  }

  // Sub-pages (Help Center, Contact Support, …) are local state, not stack
  // screens — so Android's back button / iOS swipe would otherwise pop the
  // whole Settings screen. Step out of the sub-page instead; non-back actions
  // (auth redirects, replace) still go through.
  usePreventRemove(!!subPage, ({ data }) => {
    if (data.action.type === 'GO_BACK' || data.action.type === 'POP') handleBack();
    else navigation.dispatch(data.action);
  });

  const SECTION_TITLE_KEYS: Record<string, string> = {
    profile:       'businessSettings.sectionProfile',
    account:       'businessSettings.sectionAccount',
    notifications: 'businessSettings.sectionNotifications',
    payment:       'businessSettings.sectionPayment',
    campaigns:     'businessSettings.sectionCampaigns',
    saved:         'businessSettings.sectionSaved',
    verification:  'businessSettings.sectionVerification',
    social:        'businessSettings.sectionSocial',
    privacy:       'businessSettings.sectionPrivacy',
    support:       'businessSettings.sectionSupport',
    app:           'businessSettings.sectionApp',
  };
  const SUB_PAGE_TITLE_KEYS: Record<string, string> = {
    'help-center':     'businessSettings.subHelpCenter',
    'contact-support': 'businessSettings.subContactSupport',
    'report-issue':    'businessSettings.subReportIssue',
    'faqs':            'businessSettings.subFaqs',
  };
  const topTitle = subPage
    ? t(SUB_PAGE_TITLE_KEYS[subPage] ?? 'businessSettings.sectionApp')
    : section
    ? t(SECTION_TITLE_KEYS[section] ?? 'businessSettings.sectionApp')
    : t('businessSettings.sectionApp');

  // ── Sub-page: Help Center ─────────────────────────────────────

  const HELP_FAQS = [
    { q: 'How do I post an event?', a: 'Go to Events → tap the + button → fill in your event details, budget, and requirements → publish. Creators across Nepal will begin applying within hours.' },
    { q: 'How are payments handled?', a: 'Budgets are confirmed before work begins. Once you confirm content delivery, payment is released to the creator within 5 business days via eSewa, Khalti, or FonePay.' },
    { q: 'How do I pick the right creator?', a: 'Review their follower count, engagement rate, past work, and category match. Check proposal rate against your budget, and use Nearby Events to prioritize creators local to your city — Kathmandu, Pokhara, or anywhere else in Nepal.' },
    { q: 'Can I cancel an event?', a: 'Yes, draft events can be cancelled anytime. Active events can be closed, but you may still need to pay creators who have already delivered work.' },
    { q: "What if a creator doesn't deliver?", a: 'Open a dispute from the event detail page. Our Kolab support team mediates and you are eligible for a refund if the creator fails to deliver as agreed.' },
    { q: 'How do I get my business verified?', a: 'Go to Settings → Verification and submit your company registration or PAN document. Verified businesses get a badge that builds trust with creators and improves proposal quality.' },
  ];

  function renderHelpCenter() {
    return (
      <>
        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.helpHint')}</Text>
        </HintCard>
        <View style={{ marginHorizontal: SCREEN_GUTTER, gap: 8, marginTop: 8 }}>
          {HELP_FAQS.map((item, i) => {
            const id = String(i);
            const open = expandedItems.has(id);
            return (
              <Pressable
                key={i}
                style={[styles.accordionCard, { backgroundColor: C.surface, borderColor: open ? C.brinjal1 : C.border }]}
                onPress={() => toggleExpand(id)}>
                <View style={styles.accordionHeader}>
                  <Text style={[styles.accordionTitle, { color: C.text }]}>{item.q}</Text>
                  <FontAwesome5 name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.textSecondary} />
                </View>
                {open && <Text style={[styles.accordionBody, { color: C.textSecondary }]}>{item.a}</Text>}
              </Pressable>
            );
          })}
        </View>
      </>
    );
  }

  // ── Sub-page: Contact Support ─────────────────────────────────

  const SUPPORT_TOPICS = ['Technical Issue', 'Payment Problem', 'Event Issue', 'Creator Issue', 'Billing', 'Other'];

  function renderContactSupport() {
    return (
      <>
        <SectionHeader title={t('businessSettings.getInTouchSection')} />
        <Card>
          <View style={styles.inlineForm}>
            <View style={styles.formField}>
              <Text style={[styles.formFieldLabel, { color: C.textSecondary }]}>{t('businessSettings.topicLabel')}</Text>
              <View style={styles.chipGroup}>
                {SUPPORT_TOPICS.map((topic) => {
                  const active = supportTopic === topic;
                  return (
                    <Pressable key={topic} style={[styles.chip, { borderColor: active ? C.brinjal1 : C.border, backgroundColor: active ? C.primaryLight : C.surface }]} onPress={() => setSupportTopic(topic)}>
                      <Text style={[styles.chipText, { color: active ? C.brinjal1 : C.text }]}>{topic}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.formField}>
              <TextInputWithLabel
                label={t('businessSettings.messageLabel')}
                value={supportMsg}
                onChangeText={setSupportMsg}
                onFocus={() => { bottomFieldFocusedRef.current = true; }}
                onBlur={() => { bottomFieldFocusedRef.current = false; }}
                placeholder={t('businessSettings.messagePlaceholder')}
                multiline
                numberOfLines={5}
              />
            </View>
            <View style={styles.formField}>
              <SupportAttachmentPicker colors={C} urls={supportAttachments} onChange={setSupportAttachments} />
            </View>
            <Pressable
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: C.brinjal1, opacity: supportMsg.trim() ? 1 : 0.45,
                  shadowColor: C.brinjal1, shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
                },
              ]}
              onPress={handleSupportSubmit}>
              <Text style={styles.primaryBtnText}>{t('businessSettings.sendMessageBtn')}</Text>
            </Pressable>
          </View>
        </Card>
        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.supportEmailHint', { email: flags.supportEmail ?? 'info@kolab.com.np' })}</Text>
        </HintCard>
      </>
    );
  }

  // ── Sub-page: Report Issue ────────────────────────────────────

  const REPORT_TYPES = ['App Bug', 'Payment Issue', 'Creator Issue', 'Event Problem', 'Inappropriate Content', 'Other'];

  function renderReportIssue() {
    return (
      <>
        <SectionHeader title={t('businessSettings.reportIssueSection')} />
        <Card>
          <View style={styles.inlineForm}>
            <View style={styles.formField}>
              <Text style={[styles.formFieldLabel, { color: C.textSecondary }]}>{t('businessSettings.issueTypeLabel')}</Text>
              <View style={styles.chipGroup}>
                {REPORT_TYPES.map((rtype) => {
                  const active = reportType === rtype;
                  return (
                    <Pressable key={rtype} style={[styles.chip, { borderColor: active ? C.error : C.border, backgroundColor: active ? '#FEE2E2' : C.surface }]} onPress={() => setReportType(rtype)}>
                      <Text style={[styles.chipText, { color: active ? C.error : C.text }]}>{rtype}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.formField}>
              <TextInputWithLabel
                label={t('businessSettings.descriptionLabel')}
                value={reportDesc}
                onChangeText={setReportDesc}
                onFocus={() => { bottomFieldFocusedRef.current = true; }}
                onBlur={() => { bottomFieldFocusedRef.current = false; }}
                placeholder={t('businessSettings.reportDescPlaceholder')}
                multiline
                numberOfLines={5}
              />
            </View>
            <View style={styles.formField}>
              <SupportAttachmentPicker colors={C} urls={reportAttachments} onChange={setReportAttachments} />
            </View>
            <Pressable
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: C.error, opacity: reportDesc.trim() ? 1 : 0.45,
                  shadowColor: C.error, shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
                },
              ]}
              onPress={handleReportSubmit}>
              <Text style={styles.primaryBtnText}>{t('businessSettings.submitReportBtn')}</Text>
            </Pressable>
          </View>
        </Card>
      </>
    );
  }

  // ── Sub-page: FAQs ────────────────────────────────────────────

  const FAQS = [
    { q: 'What is Kolab for businesses?', a: 'Kolab lets you find and hire local content creators across Nepal for paid collaborations — video promotions, product reviews, social media marketing, and more.' },
    { q: 'How much does it cost?', a: 'Posting events is free. A 10% platform fee applies on each completed paid collaboration, deducted from the event budget.' },
    { q: 'How do I find the right creators?', a: 'Browse creator profiles by category, follower count, platform, and location. Or post an event and let creators apply to you.' },
    { q: 'What payment methods are supported?', a: 'For Nepal-based events: eSewa, Khalti, and FonePay. Visa/Mastercard support for international events is coming soon.' },
    { q: 'Can I run multiple events at once?', a: 'Yes. You can have multiple active events simultaneously and manage all proposals in one place.' },
    { q: 'Is my business information secure?', a: 'Yes. We use industry-standard encryption. Your contact details can be hidden from your public profile in Privacy Settings.' },
    { q: 'Can I hire creators from outside my city?', a: 'Yes — Kolab covers all of Nepal. Filter by location when browsing creators, or leave it open if you want proposals from anywhere in the country.' },
  ];

  function renderFAQs() {
    return (
      <View style={{ marginHorizontal: SCREEN_GUTTER, gap: 8, marginTop: 8 }}>
        {FAQS.map((item, i) => {
          const id = `faq-${i}`;
          const open = expandedItems.has(id);
          return (
            <Pressable
              key={i}
              style={[styles.accordionCard, { backgroundColor: C.surface, borderColor: open ? C.brinjal1 : C.border }]}
              onPress={() => toggleExpand(id)}>
              <View style={styles.accordionHeader}>
                <Text style={[styles.accordionTitle, { color: C.text }]}>{item.q}</Text>
                <FontAwesome5 name={open ? 'chevron-up' : 'chevron-down'} size={16} color={C.textSecondary} />
              </View>
              {open && <Text style={[styles.accordionBody, { color: C.textSecondary }]}>{item.a}</Text>}
            </Pressable>
          );
        })}
      </View>
    );
  }

  // ── Section: Business Profile ─────────────────────────────────

  function renderProfile() {
    return (
      <>
        {/* Company Information */}
        <SectionHeader title={t('businessSettings.companyInfoSection')} />
        <Card>
          <View style={styles.inlineForm}>
            <View style={styles.formField}>
              <TextInputWithLabel
                label={t('businessSettings.businessNameLabel')}
                value={bizName}
                onChangeText={setBizName}
                placeholder={t('businessSettings.businessNamePlaceholder')}
                leftIcon="building"
              />
            </View>
            <View style={styles.formField}>
              <Text style={[styles.formFieldLabel, { color: C.textSecondary }]}>{t('businessSettings.businessLogoLabel')}</Text>
              <Pressable style={[styles.logoPicker, { backgroundColor: C.background, borderColor: C.border }]}>
                <FontAwesome5 name="building" solid size={26} color={C.textSecondary} />
                <Text style={[styles.logoPickerText, { color: C.brinjal1 }]}>{t('businessSettings.logoUploadHint')}</Text>
                <Text style={[styles.logoPickerSub, { color: C.textSecondary }]}>{t('businessSettings.logoFormatHint')}</Text>
              </Pressable>
            </View>
            <View style={styles.formField}>
              <View style={styles.labelRow}>
                <Text style={[styles.formFieldLabel, { color: C.textSecondary }]}>{t('businessSettings.businessCategoryLabel')}</Text>
                <Text style={[styles.optionalTag, { color: C.textSecondary }]}>{bizCategory.length}/{MAX_BIZ_CATEGORIES}</Text>
              </View>
              <View style={styles.chipGroup}>
                {businessCategoryOptions.map(({ name: cat }) => {
                  const active = bizCategory.includes(cat);
                  const disabled = !active && bizCategory.length >= MAX_BIZ_CATEGORIES;
                  return (
                    <Pressable
                      key={cat}
                      style={[styles.chip, { borderColor: active ? C.brinjal1 : C.border, backgroundColor: active ? C.primaryLight : C.surface, opacity: disabled ? 0.4 : 1 }]}
                      onPress={() => { if (!disabled) toggleBizCategory(cat); }}>
                      <Text style={[styles.chipText, { color: active ? C.brinjal1 : C.text, fontWeight: active ? '700' : '500' }]}>{cat}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.formField}>
              <TextInputWithLabel
                label={t('businessSettings.businessDescLabel')}
                value={bizDescription}
                onChangeText={setBizDescription}
                placeholder={t('businessSettings.businessDescPlaceholder')}
                multiline
                numberOfLines={4}
              />
            </View>
          </View>
        </Card>

        {/* Contact Information */}
        <SectionHeader title={t('businessSettings.contactInfoSection')} />
        <Card>
          <View style={styles.inlineForm}>
            {[
              { label: t('businessSettings.contactNameLabel'), value: contactName, set: setContactName, placeholder: t('businessSettings.contactNamePlaceholder'), keyboard: 'default' as const, icon: 'user' as const },
              { label: t('businessSettings.contactEmailLabel'), value: contactEmail, set: setContactEmail, placeholder: t('businessSettings.contactEmailPlaceholder'), keyboard: 'email-address' as const, icon: 'envelope' as const },
              { label: t('businessSettings.phoneNumberLabel'), value: contactPhone, set: setContactPhone, placeholder: t('businessSettings.contactPhonePlaceholder'), keyboard: 'phone-pad' as const, icon: 'phone' as const },
            ].map((f) => (
              <View key={f.label} style={styles.formField}>
                <TextInputWithLabel
                  label={f.label}
                  value={f.value}
                  onChangeText={f.set}
                  placeholder={f.placeholder}
                  keyboardType={f.keyboard}
                  autoCapitalize="none"
                  leftIcon={f.icon}
                />
              </View>
            ))}
          </View>
        </Card>

        {/* Actions */}
        <View style={styles.actionGroup}>
          <Pressable
            style={[
              styles.primaryBtn,
              {
                backgroundColor: C.brinjal1, shadowColor: C.brinjal1,
                shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
              },
            ]}
            onPress={handleSaveProfile}>
            <Text style={styles.primaryBtnText}>{t('businessSettings.saveChangesBtn')}</Text>
          </Pressable>
          <Pressable style={[styles.secondaryBtn, { borderColor: C.brinjal1 }]}>
            <Text style={[styles.secondaryBtnText, { color: C.brinjal1 }]}>{t('businessSettings.previewProfileBtn')}</Text>
          </Pressable>
        </View>
      </>
    );
  }

  // ── Section: Account & Security ───────────────────────────────

  function renderAccount() {
    const pwError  = pwSubmitted ? (!newPw ? t('businessSettings.errRequired') : newPw.length < 8 ? t('businessSettings.errPwTooShort') : undefined) : undefined;
    const cPwError = pwSubmitted ? (!confirmPw ? t('businessSettings.errRequired') : confirmPw !== newPw ? t('businessSettings.errPwMismatch') : undefined) : undefined;
    return (
      <>
        <SectionHeader title={t('businessSettings.loginSecuritySection')} />
        <Card>
          <Pressable
            style={[styles.row, { borderBottomWidth: 1, borderBottomColor: C.border }]}
            onPress={() => setShowChangePassword((v) => !v)}>
            <View
              style={[
                styles.navIonIconWrap,
                {
                  backgroundColor: '#6366F118', shadowColor: '#6366F1',
                  shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                },
              ]}
            >
              <FontAwesome5 name="key" size={16} color="#6366F1" />
            </View>
            <Text style={[styles.rowLabel, { color: C.text, flex: 1 }]}>{t('businessSettings.changePasswordLabel')}</Text>
            {!showChangePassword && <Text style={[styles.navArrow, { color: C.textSecondary }]}>›</Text>}
          </Pressable>

          {showChangePassword && (
            <View style={[styles.inlineForm, { borderBottomWidth: 1, borderBottomColor: C.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[styles.formFieldLabel, { color: C.text, fontSize: 14, flex: 1, flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">{t('businessSettings.setNewPasswordSection')}</Text>
                <Pressable onPress={closeChangePassword} hitSlop={10} style={{ flexShrink: 0, marginLeft: 8 }}>
                  <FontAwesome5 name="times-circle" solid size={22} color={C.textSecondary} />
                </Pressable>
              </View>

              <View style={styles.formField}>
                <TextInputWithLabel
                  label={t('businessSettings.newPasswordLabel')}
                  value={newPw}
                  onChangeText={(pw) => { setNewPw(pw); setPwSubmitted(false); }}
                  onFocus={() => { bottomFieldFocusedRef.current = true; }}
                  onBlur={() => { bottomFieldFocusedRef.current = false; }}
                  secureToggle
                  secureTextEntry
                  placeholder={t('businessSettings.newPasswordPlaceholder')}
                  autoCapitalize="none"
                  error={pwError}
                  leftIcon="lock"
                />
              </View>

              <View style={styles.formField}>
                <TextInputWithLabel
                  label={t('businessSettings.confirmPasswordLabel')}
                  value={confirmPw}
                  onChangeText={(pw) => { setConfirmPw(pw); setPwSubmitted(false); }}
                  onFocus={() => { bottomFieldFocusedRef.current = true; }}
                  onBlur={() => { bottomFieldFocusedRef.current = false; }}
                  secureToggle
                  secureTextEntry
                  placeholder={t('businessSettings.confirmPasswordPlaceholder')}
                  autoCapitalize="none"
                  error={cPwError}
                  leftIcon="lock"
                />
              </View>

              <Pressable
                style={[
                  styles.primaryBtn,
                  {
                    backgroundColor: C.brinjal1, shadowColor: C.brinjal1,
                    shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
                  },
                ]}
                onPress={handleChangePassword}>
                <Text style={styles.primaryBtnText}>{t('businessSettings.updatePasswordBtn')}</Text>
              </Pressable>
              <Text style={[styles.rowSub, { color: C.textSecondary }]}>{t('businessSettings.passwordHint')}</Text>
            </View>
          )}

          {!(emailStage === 'verified' && phoneStage === 'verified') && (
          <>
          {/* Email verification */}
          {emailStage === 'idle' && (
            <Pressable
              style={[styles.row, { borderBottomWidth: 1, borderBottomColor: C.border }]}
              disabled={emailLoading}
              onPress={() => {
                setEmailError('');
                if (user?.email) { handleSendEmailOtp(); return; }
                setEmailStage('enter-email');
              }}
            >
              <View
                style={[
                  styles.navIonIconWrap,
                  {
                    backgroundColor: '#0891B218', shadowColor: '#0891B2',
                    shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                  },
                ]}
              >
                <FontAwesome5 name="envelope" size={16} color="#0891B2" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.emailAddressLabel')}</Text>
                <Text style={[styles.rowSub, { color: C.textSecondary }]}>{user?.email || t('businessSettings.addVerifyEmailLabel')}</Text>
              </View>
              {emailLoading ? (
                <ActivityIndicator size="small" color={C.brinjal1} />
              ) : (
                <View style={[styles.soonBadge, { backgroundColor: C.primaryLight }]}>
                  <Text style={[styles.badgeText, { color: C.brinjal1 }]}>{user?.email ? t('businessSettings.verifyBtn') : t('businessSettings.addBadge')}</Text>
                </View>
              )}
            </Pressable>
          )}
          {emailStage === 'verified' && (
            <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: C.border }]}>
              <View
                style={[
                  styles.navIonIconWrap,
                  {
                    backgroundColor: '#0891B218', shadowColor: '#0891B2',
                    shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                  },
                ]}
              >
                <FontAwesome5 name="envelope" size={16} color="#0891B2" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.emailAddressLabel')}</Text>
                <Text style={[styles.rowSub, { color: C.textSecondary }]}>{verifiedEmail || user?.email}</Text>
              </View>
              <View style={[styles.verifiedBadge, { backgroundColor: '#DCFCE7' }]}>
                <Text style={[styles.badgeText, { color: C.active }]}>{t('businessSettings.verifiedBadge')}</Text>
              </View>
            </View>
          )}
          {emailStage === 'enter-email' && (
            <View style={[{ borderBottomWidth: 1, borderBottomColor: C.border, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={[
                      styles.navIonIconWrap,
                      {
                        backgroundColor: '#0891B218', shadowColor: '#0891B2',
                        shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                      },
                    ]}
                  >
                    <FontAwesome5 name="envelope" size={16} color="#0891B2" />
                  </View>
                  <Text style={[styles.rowLabel, { color: C.text, flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">{t('businessSettings.verifyEmailTitle')}</Text>
                </View>
                <Pressable onPress={() => { setEmailStage('idle'); setEmailInput(''); setEmailError(''); }} hitSlop={10} disabled={emailLoading} style={{ flexShrink: 0, marginLeft: 8 }}>
                  <FontAwesome5 name="times-circle" solid size={22} color={C.textSecondary} />
                </Pressable>
              </View>
              <TextInputWithLabel
                label={t('businessSettings.emailAddressLabel')}
                placeholder={t('businessSettings.emailPlaceholder')}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={emailInput}
                onChangeText={(v) => { setEmailInput(v); setEmailError(''); }}
                error={emailError}
                leftIcon="envelope"
              />
              <Pressable
                style={[styles.phoneActionBtn, { backgroundColor: C.brinjal1, opacity: emailLoading ? 0.7 : 1 }]}
                onPress={handleSendEmailOtp}
                disabled={emailLoading}
              >
                <Text style={[styles.phoneActionBtnText, { color: '#fff' }]}>{emailLoading ? t('businessSettings.sendingCodeLabel') : t('businessSettings.sendCodeBtn')}</Text>
              </Pressable>
            </View>
          )}
          {emailStage === 'enter-otp' && (
            <View style={[{ borderBottomWidth: 1, borderBottomColor: C.border, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View
                  style={[
                    styles.navIonIconWrap,
                    {
                      backgroundColor: '#0891B218', shadowColor: '#0891B2',
                      shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                    },
                  ]}
                >
                  <FontAwesome5 name="envelope" size={16} color="#0891B2" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.enterVerificationCode')}</Text>
                  <Text style={[styles.rowSub, { color: C.textSecondary }]}>{t('businessSettings.sentToEmail', { email: emailInput })}</Text>
                </View>
                <Pressable
                  onPress={() => { setEmailStage('idle'); setEmailOtp(''); setEmailError(''); }}
                  disabled={emailLoading}
                  hitSlop={8}
                  style={[styles.otpCloseBtn, { backgroundColor: C.background, borderColor: C.border }]}>
                  <FontAwesome5 name="times" solid size={16} color={C.textSecondary} />
                </Pressable>
              </View>
              <TextInput
                style={[styles.formInput, { color: C.text, borderColor: emailError ? C.error : C.border, backgroundColor: C.background, letterSpacing: 8, textAlign: 'center', fontSize: 20 }]}
                placeholder="------"
                placeholderTextColor={C.textPlaceholder}
                keyboardType="number-pad"
                maxLength={6}
                value={emailOtp}
                onChangeText={(v) => { setEmailOtp(v.replace(/[^0-9]/g, '')); setEmailError(''); }}
              />
              {!!emailError && <FieldError message={emailError} />}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  style={[styles.phoneActionBtn, { backgroundColor: C.brinjal1, opacity: emailLoading ? 0.7 : 1 }]}
                  onPress={handleVerifyEmailOtp}
                  disabled={emailLoading}
                >
                  <Text style={[styles.phoneActionBtnText, { color: '#fff' }]}>{emailLoading ? t('businessSettings.verifyingLabel') : t('businessSettings.verifyBtn')}</Text>
                </Pressable>
                <Pressable
                  style={[styles.phoneActionBtn, { backgroundColor: C.background, borderWidth: 1, borderColor: C.border }]}
                  onPress={() => { setEmailOtp(''); setEmailError(''); handleSendEmailOtp(); }}
                  disabled={emailLoading}
                >
                  <Text style={[styles.phoneActionBtnText, { color: C.textSecondary }]}>{t('businessSettings.resendBtn')}</Text>
                </Pressable>
              </View>
            </View>
          )}
          {/* Phone verification */}
          {phoneStage === 'idle' && (
            <Pressable
              style={[styles.row, { borderBottomWidth: 1, borderBottomColor: C.border }]}
              onPress={() => { setPhoneStage('enter-phone'); setPhoneInput(''); setPhoneError(''); }}
            >
              <View
                style={[
                  styles.navIonIconWrap,
                  {
                    backgroundColor: '#10B98118', shadowColor: '#10B981',
                    shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                  },
                ]}
              >
                <FontAwesome5 name="phone-alt" size={16} color="#10B981" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.phoneNumberLabel')}</Text>
                <Text style={[styles.rowSub, { color: C.textSecondary }]}>{t('businessSettings.addVerifyPhoneLabel')}</Text>
              </View>
              <View style={[styles.soonBadge, { backgroundColor: C.primaryLight }]}>
                <Text style={[styles.badgeText, { color: C.brinjal1 }]}>{t('businessSettings.addBadge')}</Text>
              </View>
            </Pressable>
          )}
          {phoneStage === 'verified' && (
            <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: C.border }]}>
              <View
                style={[
                  styles.navIonIconWrap,
                  {
                    backgroundColor: '#10B98118', shadowColor: '#10B981',
                    shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                  },
                ]}
              >
                <FontAwesome5 name="phone-alt" size={16} color="#10B981" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.phoneNumberLabel')}</Text>
                <Text style={[styles.rowSub, { color: C.textSecondary }]}>{verifiedPhone}</Text>
              </View>
              <View style={[styles.verifiedBadge, { backgroundColor: '#DCFCE7' }]}>
                <Text style={[styles.badgeText, { color: C.active }]}>{t('businessSettings.verifiedBadge')}</Text>
              </View>
            </View>
          )}
          {phoneStage === 'enter-phone' && (
            <View style={[{ borderBottomWidth: 1, borderBottomColor: C.border, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={[
                      styles.navIonIconWrap,
                      {
                        backgroundColor: '#10B98118', shadowColor: '#10B981',
                        shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                      },
                    ]}
                  >
                    <FontAwesome5 name="phone-alt" size={16} color="#10B981" />
                  </View>
                  <Text style={[styles.rowLabel, { color: C.text, flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">{t('businessSettings.verifyPhoneTitle')}</Text>
                </View>
                <Pressable onPress={() => { setPhoneStage('idle'); setPhoneInput(''); setPhoneError(''); }} hitSlop={10} disabled={phoneLoading} style={{ flexShrink: 0, marginLeft: 8 }}>
                  <FontAwesome5 name="times-circle" solid size={22} color={C.textSecondary} />
                </Pressable>
              </View>
              <TextInputWithLabel
                label={t('businessSettings.phoneNumberLabel')}
                placeholder="98XXXXXXXX"
                keyboardType="phone-pad"
                value={phoneInput}
                onChangeText={(v) => { setPhoneInput(v.replace(/[^0-9+]/g, '')); setPhoneError(''); }}
                error={phoneError}
                leftIcon="phone"
              />
              <Pressable
                style={[styles.phoneActionBtn, { backgroundColor: C.brinjal1, opacity: phoneLoading ? 0.7 : 1 }]}
                onPress={handleSendPhoneOtp}
                disabled={phoneLoading}
              >
                <Text style={[styles.phoneActionBtnText, { color: '#fff' }]}>{phoneLoading ? t('businessSettings.sendingCodeLabel') : t('businessSettings.sendCodeBtn')}</Text>
              </Pressable>
            </View>
          )}
          {phoneStage === 'enter-otp' && (
            <View style={[{ borderBottomWidth: 1, borderBottomColor: C.border, paddingHorizontal: 16, paddingVertical: 14, gap: 10 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View
                  style={[
                    styles.navIonIconWrap,
                    {
                      backgroundColor: '#10B98118', shadowColor: '#10B981',
                      shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                    },
                  ]}
                >
                  <FontAwesome5 name="phone-alt" size={16} color="#10B981" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowLabel, { color: C.text }]}>{t('businessSettings.enterVerificationCode')}</Text>
                  <Text style={[styles.rowSub, { color: C.textSecondary }]}>{t('businessSettings.sentToPhone', { phone: phoneInput })}</Text>
                </View>
                <Pressable
                  onPress={() => { setPhoneStage('idle'); setPhoneOtp(''); setPhoneError(''); setPhoneInput(''); }}
                  disabled={phoneLoading}
                  hitSlop={8}
                  style={[styles.otpCloseBtn, { backgroundColor: C.background, borderColor: C.border }]}>
                  <FontAwesome5 name="times" solid size={16} color={C.textSecondary} />
                </Pressable>
              </View>
              <TextInput
                style={[styles.formInput, { color: C.text, borderColor: phoneError ? C.error : C.border, backgroundColor: C.background, letterSpacing: 8, textAlign: 'center', fontSize: 20 }]}
                placeholder="------"
                placeholderTextColor={C.textPlaceholder}
                keyboardType="number-pad"
                maxLength={6}
                value={phoneOtp}
                onChangeText={(v) => { setPhoneOtp(v.replace(/[^0-9]/g, '')); setPhoneError(''); }}
              />
              {!!phoneError && <FieldError message={phoneError} />}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  style={[styles.phoneActionBtn, { backgroundColor: C.brinjal1, opacity: phoneLoading ? 0.7 : 1 }]}
                  onPress={handleVerifyPhoneOtp}
                  disabled={phoneLoading}
                >
                  <Text style={[styles.phoneActionBtnText, { color: '#fff' }]}>{phoneLoading ? t('businessSettings.verifyingLabel') : t('businessSettings.verifyBtn')}</Text>
                </Pressable>
                <Pressable
                  style={[styles.phoneActionBtn, { backgroundColor: C.background, borderWidth: 1, borderColor: C.border }]}
                  onPress={() => { setPhoneStage('enter-phone'); setPhoneOtp(''); setPhoneError(''); }}
                  disabled={phoneLoading}
                >
                  <Text style={[styles.phoneActionBtnText, { color: C.textSecondary }]}>{t('businessSettings.resendBtn')}</Text>
                </Pressable>
              </View>
            </View>
          )}
          </>
          )}
          {biometricSupported && (
            <SwitchRow
              faIcon={biometricLabel === 'Face ID' ? 'smile' : 'fingerprint'}
              faIconColor="#0D9488"
              label={t('businessSettings.biometricLoginLabel', { biometricLabel })}
              sub={t('businessSettings.biometricLoginSub', { biometricLabel })}
              value={biometricEnabled}
              onChange={handleToggleBiometric}
              isLast
            />
          )}
        </Card>

        <SectionHeader title={t('loginMethods.sectionTitle')} />
        <LoginMethodsCard />

        <SectionHeader title={t('businessSettings.actionsSection')} />
        <Card>
          <NavRow faIcon="pause-circle" label={t('businessSettings.deactivateAccountLabel')} sub={t('businessSettings.deactivateAccountSub')} onPress={handleDeactivateAccount} danger />
          <NavRow faIcon="trash-alt" label={t('businessSettings.deleteAccountLabel')} sub={t('businessSettings.deleteAccountSub')} onPress={handleDeleteAccount} danger isLast />
        </Card>

        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.deactivationHint')}</Text>
        </HintCard>
      </>
    );
  }

  // ── Section: Notifications ────────────────────────────────────

  function renderNotifications() {
    return (
      <>
        <Card>
          <SwitchRow
            faIcon="bell" faIconColor="#D97706"
            label={t('businessSettings.pushNotificationsLabel')}
            sub={t('businessSettings.pushNotificationsSub')}
            value={pushNotifEnabled}
            onChange={() => {
              const next = !pushNotifEnabled;
              setPushNotifEnabled(next);
              saveNotificationSettings({ pushNotificationsEnabled: next });
            }}
          />
          <SwitchRow
            faIcon="envelope" faIconColor="#0891B2"
            label={t('businessSettings.emailNotificationsLabel')}
            sub={t('businessSettings.emailNotificationsSub')}
            value={emailNotifEnabled}
            onChange={() => {
              const next = !emailNotifEnabled;
              setEmailNotifEnabled(next);
              saveNotificationSettings({ emailNotificationsEnabled: next });
            }}
          />
          <SwitchRow
            faIcon="bullhorn" faIconColor="#7C3AED"
            label={t('businessSettings.marketingEmailsLabel')}
            sub={emailNotifEnabled ? t('businessSettings.marketingEmailsSub') : t('businessSettings.marketingEmailsNeedsEmail')}
            value={emailNotifEnabled && marketingEmailsEnabled}
            disabled={!emailNotifEnabled}
            onChange={() => {
              const next = !marketingEmailsEnabled;
              setMarketingEmailsEnabled(next);
              saveNotificationSettings({ marketingEmailsEnabled: next });
            }}
          />
          <SwitchRow
            faIcon="sms" faIconColor="#16A34A"
            label={t('businessSettings.marketingSmsLabel')}
            sub={t('businessSettings.marketingSmsSub')}
            value={marketingSmsEnabled}
            onChange={() => {
              const next = !marketingSmsEnabled;
              setMarketingSmsEnabled(next);
              saveNotificationSettings({ marketingSmsEnabled: next });
            }}
            isLast
          />
        </Card>

        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.notifHint')} {t('businessSettings.marketingHint')}</Text>
        </HintCard>
      </>
    );
  }

  // ── Section: Payment History ──────────────────────────────────

  function renderPayment() {
    return (
      <>
        <Card>
          {paymentHistoryLoading ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={C.brinjal1} />
            </View>
          ) : paymentHistory.length === 0 ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <Text style={{ color: C.textSecondary, fontSize: 13 }}>{t('businessSettings.noTransactionsYet')}</Text>
            </View>
          ) : (
            paymentHistory.map((tx, idx) => (
              <View key={tx.id} style={[styles.txRow, idx < paymentHistory.length - 1 && { borderBottomWidth: 1, borderBottomColor: C.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.txDesc, { color: C.text }]} numberOfLines={1}>{tx.description}</Text>
                  <Text style={[styles.txDate, { color: C.textSecondary }]}>
                    {new Date(tx.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </Text>
                </View>
                <Text style={[styles.txAmount, { color: tx.type === 'credit' ? C.active : C.text }]}>
                  {tx.type === 'credit' ? '+' : '-'}Rs. {tx.amount.toLocaleString('en-US')}
                </Text>
              </View>
            ))
          )}
        </Card>
        {/* Receipts & Invoices — hidden for now
        <View style={{ height: 12 }} />
        <Card>
          <NavRow faIcon="receipt" ionIconColor="#6366F1" label={t('businessSettings.receiptsLabel')} onPress={() => showToast(t('businessSettings.noReceiptsToast'))} />
          <NavRow faIcon="file-invoice" ionIconColor="#6366F1" label={t('businessSettings.invoicesLabel')} onPress={() => showToast(t('businessSettings.noInvoicesToast'))} isLast />
        </Card>
        */}
      </>
    );
  }

  // ── Section: Campaign Preferences ────────────────────────────

  function renderCampaignPreferences() {
    return (
      <>
        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.prefHint')}</Text>
        </HintCard>

        <SectionHeader title={t('businessSettings.prefPlatformsSection')} />
        <Card>
          <View style={styles.chipSection}>
            <ChipGroup
              options={platformOptions.map((p) => p.name)}
              selected={prefPlatforms}
              onToggle={(v) => toggleAndSave(prefPlatforms, setPrefPlatforms, v, (next) => profileService.updateBusinessProfile({ defaultPlatforms: next }))}
            />
          </View>
        </Card>

        <SectionHeader title={t('businessSettings.prefCategoriesSection')} />
        <Card>
          <View style={styles.chipSection}>
            <ChipGroup
              options={creatorCategoryOptions.map((c) => c.name)}
              selected={prefCreatorCats}
              onToggle={(v) => toggleAndSave(prefCreatorCats, setPrefCreatorCats, v, (next) => profileService.updateBusinessProfile({ defaultCreatorCategories: next }))}
            />
          </View>
        </Card>

        <SectionHeader title={t('businessSettings.defaultBudgetSection')} />
        <Card>
          {BUDGET_RANGES.map((range, idx) => (
            <Pressable
              key={range}
              style={[styles.row, idx < BUDGET_RANGES.length - 1 && { borderBottomWidth: 1, borderBottomColor: C.border }]}
              onPress={() => {
                setPrefBudget(range);
                profileService.updateBusinessProfile({ defaultBudgetRange: range }).catch(() => toast.error(t('businessSettings.prefSaveFailed')));
              }}>
              {/* Stored value keeps "NPR" (saved as defaultBudgetRange) — only the label shows "Rs.". */}
              <Text style={[styles.rowLabel, { color: C.text }]}>{range.replace(/NPR/g, 'Rs.')}</Text>
              <View style={[styles.radioOuter, { borderColor: prefBudget === range ? C.brinjal1 : C.border }]}>
                {prefBudget === range ? <View style={[styles.radioInner, { backgroundColor: C.brinjal1 }]} /> : null}
              </View>
            </Pressable>
          ))}
        </Card>

        <Text style={[styles.saveHint, { color: C.textSecondary }]}>{t('businessSettings.autoSavedHint')}</Text>
      </>
    );
  }

  // ── Section: Saved Creators ───────────────────────────────────

  function renderSavedCreators() {
    if (savedCreators.length === 0) {
      return (
        <View style={styles.emptyState}>
          <FontAwesome5 name="bookmark" size={40} color={C.textSecondary} />
          <Text style={[styles.emptyText, { color: C.textSecondary }]}>{t('businessSettings.noSavedCreators')}</Text>
          <Text style={[styles.emptySubText, { color: C.textSecondary }]}>{t('businessSettings.noSavedSub')}</Text>
        </View>
      );
    }
    return (
      <>
        <SectionHeader title={t('businessSettings.savedCount', { count: savedCreators.length })} />
        {savedCreators.map((creator) => {
          const isEditingNote = editingNoteId === creator.id;
          return (
            <View key={creator.id} style={[styles.creatorCard, { backgroundColor: C.surface }]}>
              <View style={styles.creatorCardTop}>
                <View style={[styles.creatorAvatar, { backgroundColor: creator.avatarBg }]}>
                  <Text style={[styles.creatorAvatarText, { color: creator.avatarColor }]}>{creator.avatar}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.creatorName, { color: C.text }]}>{creator.name}</Text>
                  <Text style={[styles.creatorMeta, { color: C.textSecondary }]}>{creator.handle} · {creator.followers}</Text>
                  <View style={[styles.categoryPill, { backgroundColor: C.primaryLight }]}>
                    <Text style={[styles.categoryPillText, { color: C.brinjal1 }]}>{creator.category}</Text>
                  </View>
                </View>
                <Pressable style={[styles.removeBtn, { backgroundColor: '#FEE2E2' }]} onPress={() => removeCreator(creator.id)}>
                  <Text style={[styles.removeBtnText, { color: '#EF4444' }]}>{t('businessSettings.removeCreatorBtn')}</Text>
                </Pressable>
              </View>

              {creator.notes && !isEditingNote ? (
                <View style={[styles.noteBubble, { backgroundColor: C.background, flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
                  <FontAwesome5 name="sticky-note" size={12} color={C.textSecondary} />
                  <Text style={[styles.noteText, { color: C.textSecondary }]}>{creator.notes}</Text>
                </View>
              ) : null}

              {isEditingNote ? (
                <View style={[styles.noteEditRow, { backgroundColor: C.background }]}>
                  <View style={{ flex: 1 }}>
                    <TextInputWithLabel
                      label={t('businessSettings.notePlaceholder')}
                      value={noteText}
                      onChangeText={setNoteText}
                      autoFocus
                    />
                  </View>
                  <Pressable style={[styles.noteSaveBtn, { backgroundColor: C.brinjal1 }]} onPress={() => saveNote(creator.id)}>
                    <Text style={styles.noteSaveBtnText}>{t('businessSettings.noteSaveBtnLabel')}</Text>
                  </Pressable>
                  <Pressable onPress={() => setEditingNoteId(null)}>
                    <FontAwesome5 name="times" solid size={16} color={C.textSecondary} />
                  </Pressable>
                </View>
              ) : (
                <Pressable style={styles.addNoteBtn} onPress={() => { setEditingNoteId(creator.id); setNoteText(creator.notes); }}>
                  <Text style={[styles.addNoteText, { color: C.brinjal1 }]}>{creator.notes ? t('businessSettings.editNoteLabel') : t('businessSettings.addNoteLabel')}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </>
    );
  }

  // ── Section: Verification ─────────────────────────────────────

  function renderVerification() {
    return (
      <>
        {rejectReason && (
          <View style={[styles.hintCard, { backgroundColor: '#FEE2E2' }]}>
            <Text style={[styles.hintText, { color: '#991B1B' }]}>
              {t('businessSettings.verificationRejectedMessage', { reason: rejectReason })}
            </Text>
          </View>
        )}

        {verificationStatus !== 'verified' && (
          <HintCard>
            <Text style={[styles.hintText, { color: C.brinjal1 }]}>
              {verificationStatus === 'under_review'
                ? t('businessSettings.underReviewMessage')
                : isIndividualTaker
                  ? `${t('businessSettings.verifiedHint')} ${t('businessSettings.identityDocHint')}`
                  : t('businessSettings.verifiedHint')}
            </Text>
          </HintCard>
        )}

        <SectionHeader title={t('businessSettings.uploadDocumentsSection')} />
        <Card>
          {(isIndividualTaker
            ? [
                { label: t('businessSettings.identityDocLabel'), icon: 'id-card', status: identityDocStatus, uploading: identityUploading, upload: handleUploadIdentity },
              ]
            : [
                { label: t('businessSettings.panRegistrationLabel'), icon: 'file-invoice', status: panDocStatus, uploading: panUploading, upload: handleUploadPan },
                { label: t('businessSettings.companyRegLabel'), icon: 'building', status: companyRegDocStatus, uploading: companyRegUploading, upload: handleUploadCompanyReg },
              ]
          ).map((doc, idx, arr) => (
            <Pressable
              key={doc.label}
              style={[styles.row, idx < arr.length - 1 && { borderBottomWidth: 1, borderBottomColor: C.border }]}
              disabled={doc.uploading || doc.status === 'PENDING' || doc.status === 'APPROVED'}
              onPress={doc.upload}>
              <View
                style={[
                  styles.navIonIconWrap,
                  {
                    backgroundColor: '#6366F118', shadowColor: '#6366F1',
                    shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                  },
                ]}
              >
                <FontAwesome5 name={doc.icon} size={16} color="#6366F1" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowLabel, { color: C.text }]}>{doc.label}</Text>
                <Text style={[styles.rowSub, { color: doc.status === 'APPROVED' ? C.active : C.textSecondary }]}>
                  {doc.status === 'NONE' ? t('businessSettings.tapToUploadLabel') : t(`businessSettings.docStatus${doc.status}`)}
                </Text>
              </View>
              {doc.uploading ? (
                <ActivityIndicator size="small" color={C.brinjal1} />
              ) : doc.status === 'APPROVED' ? (
                <View style={[styles.verifiedBadge, { backgroundColor: '#DCFCE7' }]}>
                  <Text style={[styles.badgeText, { color: C.active }]}>{t('businessSettings.doneBadge')}</Text>
                </View>
              ) : doc.status === 'PENDING' ? (
                <View style={[styles.statusBadge, { backgroundColor: '#FFF7ED' }]}>
                  <Text style={[styles.badgeText, { color: C.draft }]}>{t('businessSettings.underReviewLabel')}</Text>
                </View>
              ) : doc.status === 'REJECTED' ? (
                <View style={[styles.statusBadge, { backgroundColor: '#FEE2E2' }]}>
                  <Text style={[styles.badgeText, { color: '#DC2626' }]}>{t('businessSettings.docStatusREJECTED')}</Text>
                </View>
              ) : (
                <View style={[styles.uploadBtn, { backgroundColor: C.primaryLight }]}>
                  <Text style={[styles.badgeText, { color: C.brinjal1 }]}>{t('businessSettings.uploadBtnLabel')}</Text>
                </View>
              )}
            </Pressable>
          ))}
        </Card>
      </>
    );
  }

  // ── Section: Social Accounts ───────────────────────────────────
  // Mirrors (creator)/settings.tsx's renderSocialAccounts() — see that file for
  // the OAuth flow's per-provider comments.

  function renderSocialAccounts() {
    const connectedByPlatform = new Map(socialAccounts.map((a) => [a.platform, a]));
    // Per-platform admin switches (Settings → Social Accounts) — a platform
    // switched off stays listed with a disabled "Coming soon" button.
    const PLATFORM_LIVE: Record<string, boolean> = {
      tiktok: flags.socialAccountsTiktokEnabled,
      facebook: flags.socialAccountsFacebookEnabled,
      instagram: flags.socialAccountsInstagramEnabled,
      youtube: flags.socialAccountsYoutubeEnabled,
    };
    const anyLive = CONNECTABLE_SOCIAL_PLATFORMS.some((p) => PLATFORM_LIVE[p.id]);

    return (
      <>
        {anyLive && (
          <View style={[styles.socialInfoPill, { backgroundColor: C.primaryLight }]}>
            <FontAwesome5 name="info-circle" solid size={11} color={C.brinjal1} />
            <Text style={[styles.socialInfoPillText, { color: C.brinjal1 }]}>
              {t('businessSettings.connectHint')}
            </Text>
          </View>
        )}
        <Card>
          {CONNECTABLE_SOCIAL_PLATFORMS.map((p, idx) => {
            const acct = connectedByPlatform.get(p.id);
            const isConnecting = connectingPlatform === p.id;
            const isLive = PLATFORM_LIVE[p.id];
            const isLast = idx === CONNECTABLE_SOCIAL_PLATFORMS.length - 1;
            // TikTok's near-black brand color vanishes on the dark palette — swap
            // it for the theme text color everywhere this row uses the brand hue.
            const pc = readableOnSurface(p.color, isDark, C.text);
            const pcOnBtn = pc === p.color ? '#fff' : C.background;
            return (
              <View key={p.id} style={[styles.row, styles.socialRow, !isLast && { borderBottomWidth: 1, borderBottomColor: C.border }]}>
                <View
                  style={[
                    styles.socialIconWrap,
                    {
                      backgroundColor: pc + '18', shadowColor: pc,
                      shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 4,
                    },
                  ]}
                >
                  <FontAwesome5 name={p.iconName} size={20} color={pc} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.connectPlatformNameRow}>
                    <Text style={[styles.socialPlatformName, { color: C.text }]}>{p.label}</Text>
                    {acct?.connectedViaOAuth && (
                      <FontAwesome5 name="check-circle" solid size={14} color="#16A34A" />
                    )}
                  </View>
                  {acct ? (
                    <>
                      <View style={styles.socialMetaRow}>
                        <View style={[styles.socialFollowerBadge, { backgroundColor: pc + '15' }]}>
                          <Text style={[styles.socialFollowerBadgeText, { color: pc }]}>
                            {fmtCount(String(acct.followers))} {p.followersLabel.toLowerCase()}
                          </Text>
                        </View>
                      </View>
                    </>
                  ) : (
                    <>
                      {p.id === 'instagram' && isLive && (
                        <Pressable disabled={isConnecting} onPress={() => void handleConnectInstagramDirect()} hitSlop={4}>
                          <Text style={[styles.connectInstagramDirectLink, { color: pc }]}>
                            {t('businessSettings.connectInstagramDirectly')}
                          </Text>
                        </Pressable>
                      )}
                    </>
                  )}
                </View>
                <View style={styles.socialActions}>
                  {acct ? (
                    <Pressable style={styles.socialDisconnectBtn} onPress={() => deleteSocialAccount(acct)} hitSlop={8}>
                      <FontAwesome5 name="times" solid size={14} color={C.error} />
                    </Pressable>
                  ) : !isLive ? (
                    <View style={[styles.connectBtn, { backgroundColor: C.border }]} accessibilityState={{ disabled: true }}>
                      <Text style={[styles.connectBtnText, { color: C.textPlaceholder }]}>{t('businessSettings.socialComingSoonBtn')}</Text>
                    </View>
                  ) : (
                    <Pressable
                      style={[styles.connectBtn, { backgroundColor: pc, opacity: isConnecting ? 0.7 : 1 }]}
                      disabled={isConnecting}
                      onPress={() => {
                        if (p.id === 'youtube') handleConnectYoutube();
                        else if (p.id === 'tiktok') void handleConnectTiktok();
                        else if (p.id === 'facebook') handleConnectFacebook();
                        else if (p.id === 'instagram') handleConnectInstagram();
                      }}>
                      {isConnecting
                        ? <ActivityIndicator size="small" color={pcOnBtn} />
                        : <Text style={[styles.connectBtnText, { color: pcOnBtn }]}>{t('businessSettings.connectBtn')}</Text>}
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })}
        </Card>

        {/* Facebook Page / linked-Instagram picker — only shown when more than one
            qualifying Page exists (auto-selected otherwise). */}
        <Modal visible={!!pagePicker} transparent animationType="fade" onRequestClose={() => setPagePicker(null)}>
          <Pressable style={styles.sheetBackdrop} onPress={() => setPagePicker(null)} />
          <View style={[styles.pagePickerSheet, { backgroundColor: C.surface }]}>
            <Text style={[styles.pagePickerTitle, { color: C.text }]}>
              {pagePicker?.mode === 'instagram' ? t('businessSettings.pickInstagramPage') : t('businessSettings.pickFacebookPage')}
            </Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {pagePicker?.pages.map((p) => (
                <Pressable
                  key={p.id}
                  style={[styles.pagePickerRow, { borderBottomColor: C.border }]}
                  disabled={connectingPlatform !== null}
                  onPress={() => {
                    if (!pagePicker) return;
                    if (pagePicker.mode === 'facebook') void finishFacebookConnect(pagePicker.accessToken, p.id);
                    else void finishInstagramConnect(pagePicker.accessToken, p.id);
                  }}>
                  <Text style={[styles.pagePickerRowTitle, { color: C.text }]}>
                    {pagePicker?.mode === 'instagram' ? `@${p.instagramUsername ?? p.name}` : p.name}
                  </Text>
                  {pagePicker?.mode === 'facebook' && (
                    <Text style={[styles.pagePickerRowSub, { color: C.textSecondary }]}>{fmtCount(String(p.fanCount))} {t('businessSettings.followers')}</Text>
                  )}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable style={styles.pagePickerCancel} onPress={() => setPagePicker(null)}>
              <Text style={[styles.pagePickerCancelText, { color: C.textSecondary }]}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
        </Modal>
      </>
    );
  }

  // ── Section: Notification Settings ─────────────────────────────

  async function saveNotificationSettings(patch: Partial<NotificationSettings>) {
    try {
      await notificationService.updateSettings(patch);
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.notifSaveFailed')));
    }
  }

  // ── Section: Privacy Settings ─────────────────────────────────

  async function savePrivacy(patch: {
    showPublicProfile?: boolean; hideContactDetails?: boolean; allowDirectMessages?: boolean;
    hideSocialLinks?: boolean;
  }) {
    try {
      await businessService.updatePrivacy(patch);
    } catch (e) {
      toast.error(errorText(e, t('businessSettings.privacySaveFailed')));
    }
  }

  function renderPrivacy() {
    return (
      <>
        <SectionHeader title={t('businessSettings.visibilitySection')} />
        <Card>
          <SwitchRow
            iconNode={<FontAwesome5 name="eye" size={20} color={C.brinjal1} />}
            label={t('businessSettings.showProfileLabel')}
            sub={t('businessSettings.showProfileSub')}
            value={showProfilePublic}
            onChange={() => {
              const next = !showProfilePublic;
              setShowProfilePublic(next);
              savePrivacy({ showPublicProfile: next });
            }}
          />
          <SwitchRow
            iconNode={<FontAwesome5 name="lock" solid size={20} color={C.brinjal1} />}
            label={t('businessSettings.hideContactLabel')}
            sub={t('businessSettings.hideContactSub')}
            value={hideContactDetails}
            onChange={() => {
              const next = !hideContactDetails;
              setHideContactDetails(next);
              savePrivacy({ hideContactDetails: next });
            }}
          />
          <SwitchRow
            iconNode={<FontAwesome5 name="share-alt" solid size={20} color={C.brinjal1} />}
            label={t('businessSettings.hideSocialLabel')}
            sub={t('businessSettings.hideSocialSub')}
            value={hideSocialLinksPriv}
            onChange={() => {
              const next = !hideSocialLinksPriv;
              setHideSocialLinksPriv(next);
              savePrivacy({ hideSocialLinks: next });
            }}
            isLast
          />
        </Card>
      </>
    );
  }

  // ── Section: Support ──────────────────────────────────────────

  function renderSupport() {
    return (
      <>
        {/* Instant channels first (WhatsApp / phone / email from the admin's
            support contacts); the in-app forms and FAQs follow. */}
        <View style={{ marginHorizontal: SCREEN_GUTTER, marginBottom: SPACING.lg }}>
          <SupportChannels context="business" />
        </View>
        <Card>
          <NavRow ionIcon="user-shield"             ionIconColor="#DC2626" label={t('safety.helpTitle')}                     onPress={() => router.push('/help-safety')} />
          <NavRow ionIcon="ban"                     ionIconColor="#6B7280" label={t('safety.blockedUsers')}                  onPress={() => router.push('/blocked-users')} />
          <NavRow ionIcon="question-circle"         ionIconColor="#0891B2" label={t('businessSettings.helpCenterNavLabel')}  onPress={() => setSubPage('help-center')} />
          <NavRow ionIcon="comment-alt" ionIconColor="#7C3AED" label={t('businessSettings.contactSupportLabel')} onPress={() => setSubPage('contact-support')} />
          <NavRow ionIcon="exclamation-triangle"             ionIconColor="#EF4444" label={t('businessSettings.reportIssueLabel')}    onPress={() => setSubPage('report-issue')} />
          <NavRow ionIcon="book-open"              ionIconColor="#F59E0B" label={t('businessSettings.faqsLabel')}           onPress={() => setSubPage('faqs')} isLast />
        </Card>
        <HintCard>
          <Text style={[styles.hintText, { color: C.brinjal1 }]}>{t('businessSettings.supportHint')}</Text>
        </HintCard>
      </>
    );
  }

  // ── Section: App Settings ─────────────────────────────────────

  function renderAppSettings() {
    return (
      <>
        <SectionHeader title={t('businessSettings.languageSection')} />
        <View style={{ marginHorizontal: SCREEN_GUTTER, gap: 10 }}>
          {LANGUAGE_OPTIONS.map((lang) => {
            const active = selectedLang === lang.label;
            return (
              <Pressable
                key={lang.label}
                onPress={() => {
                  setSelectedLang(lang.label);
                  setLanguage(langLabelToCode(lang.label));
                }}
                style={[
                  styles.langCard,
                  { backgroundColor: C.surface, borderColor: active ? C.brinjal1 : C.border },
                ]}>
                <Text style={styles.langFlag}>{lang.flag}</Text>
                <View style={{ flex: 1 }}>
                  <View style={styles.langNameRow}>
                    <Text style={[styles.langName, { color: C.text }]}>{lang.label}</Text>
                    <Text style={[styles.langNative, { color: C.textSecondary }]}>{lang.native}</Text>
                  </View>
                  <Text style={[styles.langDesc, { color: C.textSecondary }]}>{lang.desc}</Text>
                </View>
                {active ? (
                  <View style={[styles.activeLangCheck, { backgroundColor: C.brinjal1 }]}>
                    <FontAwesome5 name="check" solid size={13} color="#fff" />
                  </View>
                ) : (
                  <View style={[styles.inactiveLangCircle, { borderColor: C.border }]} />
                )}
              </Pressable>
            );
          })}
        </View>

        <SectionHeader title={t('businessSettings.appearanceSection')} />
        <Card>
          <SwitchRow faIcon="moon" faIconColor="#6366F1" label={t('businessSettings.darkModeLabel')} sub={t('businessSettings.darkModeSub')} value={isDark} onChange={toggleDark} isLast />
        </Card>
      </>
    );
  }

  // ── Main Settings ─────────────────────────────────────────────

  function renderMainSettings() {
    return (
      <>
        <SectionHeader title={t('businessSettings.accountSection')} />
        <Card>
          <View style={[styles.accountCard, { borderBottomWidth: 1, borderBottomColor: C.border }]}>
            <View style={[styles.accountAvatar, { backgroundColor: C.brinjal1 }]}>
              <Text style={styles.accountAvatarText}>{(user?.name ?? 'B')[0].toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.accountName, { color: C.text }]}>{user?.name ?? 'Business'}</Text>
              <Text style={[styles.accountEmail, { color: C.textSecondary }]}>{user?.email ?? 'business@example.com'}</Text>
            </View>
            <Pressable style={[styles.editBtn, { backgroundColor: C.primaryLight }]} onPress={() => router.push('/(business)/settings?section=profile' as Parameters<typeof router.push>[0])}>
              <Text style={[styles.editBtnText, { color: C.brinjal1 }]}>{t('businessSettings.editBtnLabel')}</Text>
            </Pressable>
          </View>
          <NavRow faIcon="building" ionIconColor="#6366F1" label={t('businessSettings.businessProfileNav')}  onPress={() => router.push('/(business)/settings?section=profile' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="check-circle" ionIconColor="#10B981" label={t('businessSettings.verificationNav')}      onPress={() => router.push('/(business)/settings?section=verification' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="trash-alt" label={t('businessSettings.deleteAccountNav')}   onPress={handleDeleteAccount} danger isLast />
        </Card>

        <SectionHeader title={t('businessSettings.preferencesSection')} />
        <Card>
          <NavRow faIcon="bell" ionIconColor="#D97706" label={t('businessSettings.notificationsNav')}    onPress={() => router.push('/(business)/settings?section=notifications' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="credit-card" ionIconColor="#059669" label={t('businessSettings.paymentSettingsNav')}  onPress={() => router.push('/(business)/settings?section=payment' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="bullseye" ionIconColor="#DC2626" label={t('businessSettings.eventPreferencesNav')} onPress={() => router.push('/(business)/settings?section=campaigns' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="bookmark" ionIconColor="#6366F1" label={t('businessSettings.savedCreatorsNav')}    onPress={() => router.push('/(business)/settings?section=saved' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="lock" ionIconColor="#6366F1" label={t('businessSettings.privacySettingsNav')}  onPress={() => router.push('/(business)/settings?section=privacy' as Parameters<typeof router.push>[0])} />
          <NavRow faIcon="shield-alt" label={t('businessSettings.accountSecurityNav')} onPress={() => router.push('/(business)/settings?section=account' as Parameters<typeof router.push>[0])} isLast />
        </Card>

        <SectionHeader title={t('businessSettings.appSection')} />
        <Card>
          <SwitchRow faIcon="moon" faIconColor="#6366F1" label={t('businessSettings.darkModeLabel')} value={isDark} onChange={toggleDark} isLast />
        </Card>

        <SectionHeader title={t('businessSettings.helpSection')} />
        <Card>
          <NavRow faIcon="question-circle" ionIconColor="#6366F1" label={t('businessSettings.supportNav')} onPress={() => router.push('/(business)/settings?section=support' as Parameters<typeof router.push>[0])} isLast />
        </Card>
      </>
    );
  }

  // ── Render ────────────────────────────────────────────────────

  return (
    <ColorCtx.Provider value={C}>
      <SafeAreaView style={[styles.container, { backgroundColor: C.background }]} edges={['top']}>
        <MaxWidthContainer>
        {/* Top bar */}
        <View style={{ backgroundColor: C.surface }}>
          <View style={styles.topBar}>
            <BackButton onPress={handleBack} />
            <Text style={[styles.topTitle, { color: C.text }]}>{topTitle}</Text>
            <View style={{ width: 36 }} />
          </View>
          <View style={[styles.headerSeparator, { backgroundColor: C.border }]} />
        </View>

        {/* No `behavior` prop — the ScrollView's `automaticallyAdjustKeyboardInsets` already
            handles iOS precisely on its own; stacking KeyboardAvoidingView's `padding` on top
            of that double-compensates for the same keyboard, pushing content up too far. */}
        <KeyboardAvoidingView style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets>

          {/* Sub-pages */}
          {subPage === 'help-center'      && renderHelpCenter()}
          {subPage === 'contact-support'  && renderContactSupport()}
          {subPage === 'report-issue'     && renderReportIssue()}
          {subPage === 'faqs'             && renderFAQs()}

          {/* Sections */}
          {!subPage && !section                    && renderMainSettings()}
          {!subPage && section === 'profile'       && renderProfile()}
          {!subPage && section === 'account'       && renderAccount()}
          {!subPage && section === 'notifications' && renderNotifications()}
          {!subPage && section === 'payment'       && renderPayment()}
          {!subPage && section === 'campaigns'     && renderCampaignPreferences()}
          {!subPage && section === 'saved'         && renderSavedCreators()}
          {!subPage && section === 'verification'  && renderVerification()}
          {!subPage && section === 'social'        && renderSocialAccounts()}
          {!subPage && section === 'privacy'       && renderPrivacy()}
          {!subPage && section === 'support'       && renderSupport()}
          {!subPage && section === 'app'           && renderAppSettings()}

          <View style={{ height: 48 }} />
        </ScrollView>
        </KeyboardAvoidingView>
        </MaxWidthContainer>

        <AppModal
          visible={appModal.visible}
          type={appModal.type}
          title={appModal.title}
          body={appModal.body}
          confirmLabel={appModal.confirmLabel}
          warning={appModal.warning}
          onConfirm={appModal.onConfirm}
          onCancel={closeAppModal}
        />
      </SafeAreaView>
    </ColorCtx.Provider>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingTop: SPACING.lg, paddingBottom: SPACING.xxxl },

  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: SCREEN_GUTTER, paddingVertical: SPACING.md,
  },
  headerSeparator: { height: StyleSheet.hairlineWidth, marginHorizontal: SCREEN_GUTTER },
  topTitle: { fontSize: 18, fontFamily: F.bold, lineHeight: 27 },

  // marginHorizontal matches card/hintCard's 16 below — this used to be a
  // stray 20 (same copy-pasted mismatch as edit-profile.tsx and the creator
  // settings screen), so the section label sat 4px further in than the card.
  sectionHeader: {
    fontSize: 11, letterSpacing: 0,
    marginTop: 20, marginBottom: 6, marginHorizontal: SCREEN_GUTTER, fontFamily: F.bold,
  },
  card: {
    marginHorizontal: SCREEN_GUTTER, borderRadius: RADIUS.md,
    ...SHADOW.card, overflow: 'hidden',
  },
  hintCard: { marginHorizontal: SCREEN_GUTTER, borderRadius: RADIUS.sm, padding: SPACING.md, marginTop: 8, marginBottom: 4 },
  hintText: { fontSize: 13, lineHeight: 20, fontFamily: F.regular },
  saveHint: { textAlign: 'center', fontSize: 12, marginTop: 8, marginHorizontal: SCREEN_GUTTER, fontFamily: F.regular },

  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 13, gap: 12 },
  rowIconNode: { width: 24, alignItems: 'center' },
  // `includeFontPadding: false` (Android only prop, harmless no-op on iOS) strips the extra
  // vertical padding Android adds above/below custom-font glyphs by default — without it, a
  // single-line label next to a precisely-centered icon box reads as vertically off-center
  // even though the flex `alignItems: 'center'` math is correct.
  // No `flex: 1` here — the wrapping navTextCol/navTextColWithSub View now owns that (see below),
  // so this Text sizes to its natural content height and can be genuinely centered within it.
  rowLabel: { fontSize: 15, lineHeight: 23, fontFamily: F.medium, includeFontPadding: false },
  rowSub: { fontSize: 12, lineHeight: 18, marginTop: 1, fontFamily: F.regular, includeFontPadding: false },
  // Single-line rows (no `sub`) get a fixed height matching navIonIconWrap (34) with its own
  // `justifyContent: 'center'` — this centers the text against a box of the exact same known
  // height as the icon, so the two are guaranteed pixel-aligned regardless of any font-metric
  // quirks, rather than relying on the row's `alignItems: 'center'` measuring each child's own
  // (font-metric-dependent) content height. Two-line rows (`sub` present) keep flexible height —
  // there, centering the icon against the full label+sub block is the correct look, not a bug.
  navTextCol: { flex: 1, height: 34, justifyContent: 'center' },
  navTextColWithSub: { flex: 1 },
  navRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  navArrow: { fontSize: 18 },
  navValue: { fontSize: 14, fontFamily: F.regular },

  chipSection: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  chipGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: RADIUS.full, borderWidth: 1.5 },
  chipText: { fontSize: 13, fontFamily: F.medium },

  logoPicker: { borderRadius: RADIUS.md, borderWidth: 1.5, borderStyle: 'dashed', height: 100, justifyContent: 'center', alignItems: 'center', gap: 4 },
  logoPickerText: { fontSize: 13, fontFamily: F.bold },
  logoPickerSub: { fontSize: 11, fontFamily: F.regular },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  optionalTag: { fontSize: 12, fontFamily: F.regular },

  socialInputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: RADIUS.sm, paddingHorizontal: 10, height: 48, gap: 8 },
  socialIconCircle: { width: 30, height: 30, borderRadius: RADIUS.sm, justifyContent: 'center', alignItems: 'center', flexShrink: 0 },
  socialInput: { flex: 1, fontSize: 14, fontFamily: F.regular },

  actionGroup: { marginHorizontal: SCREEN_GUTTER, marginTop: 20, gap: 10 },
  primaryBtn: { borderRadius: RADIUS.full, paddingVertical: 14, alignItems: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 15, fontFamily: F.bold },
  secondaryBtn: { borderRadius: RADIUS.md, paddingVertical: 13, alignItems: 'center', borderWidth: 1.5 },
  secondaryBtnText: { fontSize: 15, fontFamily: F.bold },

  inlineForm: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16, gap: 14 },
  formField: { gap: 5 },
  formFieldLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, fontFamily: F.bold },
  formInput: { borderRadius: RADIUS.sm, borderWidth: 1.5, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14, fontFamily: F.regular },
  checkboxOuter: { width: 22, height: 22, borderRadius: RADIUS.sm, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  radioOuter: { width: 22, height: 22, borderRadius: RADIUS.full, borderWidth: 2, justifyContent: 'center', alignItems: 'center' },
  radioInner: { width: 11, height: 11, borderRadius: RADIUS.full },

  txRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 13, gap: 12 },
  txDesc: { fontSize: 14, fontFamily: F.semibold },
  txDate: { fontSize: 12, marginTop: 2, fontFamily: F.regular },
  txAmount: { fontSize: 14, fontFamily: F.bold },

  accountCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: SPACING.lg, paddingBottom: 12 },
  accountAvatar: { width: 50, height: 50, borderRadius: RADIUS.full, justifyContent: 'center', alignItems: 'center' },
  accountAvatarText: { fontSize: 20, color: '#fff', fontFamily: F.bold },
  accountName: { fontSize: 16, fontFamily: F.bold },
  accountEmail: { fontSize: 13, marginTop: 2, fontFamily: F.regular },
  editBtn: { borderRadius: RADIUS.sm, paddingHorizontal: 14, paddingVertical: 6 },
  editBtnText: { fontSize: 13, fontFamily: F.bold },

  soonBadge: { borderRadius: RADIUS.sm, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontFamily: F.bold },
  verifiedBadge: { borderRadius: RADIUS.sm, paddingHorizontal: 8, paddingVertical: 3 },
  statusBadge: { borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 4 },
  uploadBtn: { borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 4 },

  creatorCard: { marginHorizontal: SCREEN_GUTTER, marginBottom: 12, borderRadius: RADIUS.md, padding: SPACING.lg, ...SHADOW.card },
  creatorCardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  creatorAvatar: { width: 46, height: 46, borderRadius: RADIUS.full, justifyContent: 'center', alignItems: 'center' },
  creatorAvatarText: { fontSize: 16, fontFamily: F.bold },
  creatorName: { fontSize: 14, fontFamily: F.bold },
  creatorMeta: { fontSize: 12, marginTop: 2, fontFamily: F.regular },
  categoryPill: { alignSelf: 'flex-start', borderRadius: RADIUS.sm, paddingHorizontal: 8, paddingVertical: 2, marginTop: 4 },
  categoryPillText: { fontSize: 11, fontFamily: F.semibold },
  removeBtn: { borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 5 },
  removeBtnText: { fontSize: 12, fontFamily: F.bold },
  noteBubble: { marginTop: 10, borderRadius: RADIUS.sm, padding: 10 },
  noteText: { fontSize: 13, fontFamily: F.regular },
  addNoteBtn: { paddingTop: 10 },
  addNoteText: { fontSize: 13, fontFamily: F.semibold },
  noteEditRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, borderRadius: RADIUS.sm, padding: 8 },
  noteSaveBtn: { borderRadius: RADIUS.sm, paddingHorizontal: 12, paddingVertical: 6 },
  noteSaveBtnText: { color: '#fff', fontSize: 12, fontFamily: F.bold },

  emptyState: { alignItems: 'center', paddingTop: 60, gap: 10 },
  emptyText: { fontSize: 16, fontFamily: F.semibold },
  emptySubText: { fontSize: 13, fontFamily: F.regular },

  faqCard: { borderRadius: RADIUS.md, padding: SPACING.lg, gap: 6, ...SHADOW.card },
  faqQ: { fontSize: 14, lineHeight: 21, fontFamily: F.bold },
  faqA: { fontSize: 13, lineHeight: 20, fontFamily: F.regular },

  accordionCard: { borderRadius: RADIUS.md, borderWidth: 1.5, overflow: 'hidden', backgroundColor: 'transparent' },
  accordionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: SPACING.lg },
  accordionTitle: { flex: 1, fontSize: 14, lineHeight: 21, fontFamily: F.bold },
  accordionBody: { fontSize: 13, lineHeight: 20, paddingHorizontal: SPACING.lg, paddingBottom: SPACING.lg, fontFamily: F.regular },
  navIonIconWrap: { width: 34, height: 34, borderRadius: RADIUS.md, justifyContent: 'center', alignItems: 'center' },

  otpCloseBtn: { width: 30, height: 30, borderRadius: RADIUS.full, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center', flexShrink: 0 },

  phoneError: { fontSize: 12, fontFamily: F.regular, marginTop: -4 },
  phoneActionBtn: { flex: 1, borderRadius: RADIUS.sm, paddingVertical: 11, alignItems: 'center', justifyContent: 'center' },
  phoneActionBtnText: { fontSize: 14, fontFamily: F.semibold },

  langCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    borderRadius: RADIUS.md, borderWidth: 2, padding: SPACING.lg,
    ...SHADOW.card,
  },
  langFlag: { fontSize: 32 },
  langNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 },
  langName: { fontSize: 15, fontFamily: F.bold },
  langNative: { fontSize: 13, fontFamily: F.regular },
  langDesc: { fontSize: 12, fontFamily: F.regular },
  activeLangCheck: { width: 24, height: 24, borderRadius: RADIUS.full, justifyContent: 'center', alignItems: 'center' },
  inactiveLangCircle: { width: 24, height: 24, borderRadius: RADIUS.full, borderWidth: 2 },

  // ── Social Accounts ────────────────────────────────────────────────────────
  socialRow: { alignItems: 'center' },
  socialIconWrap: { width: 42, height: 42, borderRadius: RADIUS.md, justifyContent: 'center', alignItems: 'center' },
  socialPlatformName: { fontSize: 14, fontFamily: F.bold },
  socialActions: { flexDirection: 'row', gap: 6 },
  socialDisconnectBtn: { width: 28, height: 28, borderRadius: RADIUS.full, backgroundColor: '#FEE2E2', justifyContent: 'center', alignItems: 'center' },
  socialInfoPill: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginHorizontal: SCREEN_GUTTER, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: RADIUS.md },
  socialInfoPillText: { flex: 1, fontSize: 11, lineHeight: 15, fontFamily: F.medium },
  socialComingSoonBanner: { marginHorizontal: SCREEN_GUTTER, marginTop: 12, borderRadius: RADIUS.lg, borderWidth: 1, padding: SPACING.lg, alignItems: 'center' },
  socialComingSoonIconWrap: { width: 40, height: 40, borderRadius: RADIUS.full, justifyContent: 'center', alignItems: 'center', marginBottom: 8 },
  socialComingSoonTitle: { fontSize: 14, fontFamily: F.bold, marginBottom: 4, textAlign: 'center' },
  socialComingSoonSub: { fontSize: 12, fontFamily: F.regular, textAlign: 'center', lineHeight: 17 },
  connectPlatformNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  connectInstagramDirectLink: { fontSize: 11, marginTop: 3, fontFamily: F.bold, textDecorationLine: 'underline' },
  connectBtn:     { borderRadius: RADIUS.sm, paddingHorizontal: 14, height: 32, justifyContent: 'center', alignItems: 'center', minWidth: 84 },
  connectBtnText: { fontSize: 12, fontFamily: F.bold, color: '#fff' },
  socialMetaRow: { flexDirection: 'row', marginTop: 3, marginBottom: 2 },
  socialFollowerBadge: { borderRadius: RADIUS.sm, paddingHorizontal: 8, paddingVertical: 2 },
  socialFollowerBadgeText: { fontSize: 11, fontFamily: F.bold },

  // ── Facebook/Instagram Page picker ──────────────────────────────────────────
  pagePickerSheet: {
    position: 'absolute', top: '25%', left: 20, right: 20,
    borderRadius: RADIUS.lg, padding: 16, maxHeight: '55%',
    ...SHADOW.floating,
  },
  pagePickerTitle: { fontSize: 16, fontFamily: F.bold, marginBottom: 8 },
  pagePickerRow: { paddingVertical: 12, borderBottomWidth: 1 },
  pagePickerRowTitle: { fontSize: 14, fontFamily: F.semibold },
  pagePickerRowSub: { fontSize: 12, fontFamily: F.regular, marginTop: 2 },
  pagePickerCancel: { paddingVertical: 12, alignItems: 'center' },
  pagePickerCancelText: { fontSize: 14, fontFamily: F.semibold },
  sheetBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
});
