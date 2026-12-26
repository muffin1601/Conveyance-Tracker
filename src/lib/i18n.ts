/**
 * Minimal, dependency-free bilingual support (English / Hindi) for the
 * employee-facing Check In page.
 *
 * Deliberately not next-intl/react-i18next: the app has exactly two
 * languages and one primary screen to cover, so a flat dictionary plus one
 * lookup function is the honest tool — no routing changes, no new
 * dependency, no config to maintain.
 *
 * The language choice lives in a cookie (same pattern as `watcon_employee` in
 * lib/auth.ts), so the server component renders the right language on the
 * very first paint — no flash of English before a client-side toggle kicks
 * in, which matters for a "foolproof for non-technical users" screen.
 */

export const LANG_COOKIE = "watcon_lang";
export type Lang = "en" | "hi";
export const DEFAULT_LANG: Lang = "en";

export function isLang(v: string | undefined): v is Lang {
  return v === "en" || v === "hi";
}

/**
 * Every user-facing string on the Check In page. Keys are the English text's
 * intent, not the text itself, so a copy change never silently breaks a
 * lookup. Grouped by the section of the page they appear in.
 */
const DICT = {
  // ── Navigation ──────────────────────────────────────────────────
  navCheckIn: { en: "Check In", hi: "चेक इन" },
  navAdmin: { en: "Admin", hi: "एडमिन" },
  navSettings: { en: "Settings", hi: "सेटिंग्स" },
  languageToggle: { en: "हिंदी", hi: "English" },

  // ── Page intro ──────────────────────────────────────────────────
  logSiteVisit: { en: "Log Site Visit", hi: "साइट विज़िट दर्ज करें" },
  introShort: {
    en: "Your first trip starts from {office}; each next trip starts where the last one ended. Distance and amount are worked out for you.",
    hi: "आपकी पहली trip {office} से शुरू होती है; हर अगली trip पिछली जगह से। Distance और amount अपने आप निकलता है।",
  },
  step1Title: { en: "Your name", hi: "आपका नाम" },
  step2Title: { en: "Where are you?", hi: "आप कहाँ हैं?" },
  step3Title: { en: "How did you travel?", hi: "आप कैसे आए?" },
  step4Title: { en: "Confirm you're at the location", hi: "पुष्टि करें कि आप वहीं हैं" },
  tripSummaryTitle: { en: "This trip", hi: "यह trip" },
  youWillBePaid: { en: "Conveyance", hi: "Conveyance" },
  miscForName: { en: "Expenses for {name}", hi: "{name} के खर्चे" },
  miscPickNameFirst: {
    en: "Select your name in Step 1 above to add and see your expenses.",
    hi: "खर्चे दर्ज करने और देखने के लिए ऊपर Step 1 में अपना नाम चुनें।",
  },
  waitingReason: { en: "Why waiting", hi: "क्यों रुकी है" },
  attemptsSoFar: { en: "{n} tries so far", hi: "अब तक {n} कोशिश" },
  introFirstTrip: {
    en: "Your first trip starts from {office} by default (a different starting point can be set for you in Settings). After that, each visit starts from your last destination. Distance & amount are calculated automatically.",
    hi: "आपकी पहली trip डिफ़ॉल्ट रूप से {office} से शुरू होती है (Settings में आपके लिए अलग starting point सेट किया जा सकता है)। उसके बाद, हर visit आपकी पिछली जगह से शुरू होगी। Distance और amount अपने आप निकल जाएगा।",
  },
  miscExpensesTitle: { en: "Miscellaneous Expenses", hi: "अन्य खर्चे" },
  miscExpensesIntro: {
    en: "Record non-conveyance expenses — parking, toll, food, and more. These are kept separate from conveyance but appear in your day summary and reports.",
    hi: "आने-जाने के अलावा के खर्चे यहाँ दर्ज करें — parking, toll, खाना, वगैरह। ये conveyance से अलग रखे जाते हैं, पर आपकी day summary और reports में दिख जाते हैं।",
  },
  todaysSummary: { en: "Today's Summary", hi: "आज का हिसाब" },
  thisMonthsEntries: { en: "My Entries This Month", hi: "इस महीने की मेरी एंट्रियाँ" },
  summaryPeriod: { en: "Choose summary period", hi: "हिसाब की अवधि चुनें" },
  todayOption: { en: "Today", hi: "आज" },
  thisMonthOption: { en: "This month", hi: "इस महीने" },
  myMonthlySummary: { en: "My Monthly Summary", hi: "मेरा मासिक हिसाब" },
  currentMonthLabel: { en: "Current month", hi: "चालू महीना" },
  selectNameToSeeMonthlySummary: {
    en: "Select your name above to see your monthly totals.",
    hi: "अपना मासिक हिसाब देखने के लिए ऊपर अपना नाम चुनें।",
  },
  conveyanceAmount: { en: "Conveyance", hi: "यात्रा राशि" },

  // ── Employee picker ─────────────────────────────────────────────
  yourName: { en: "Your Name", hi: "आपका नाम" },
  selectYourName: { en: "— Select your name —", hi: "— अपना नाम चुनें —" },
  searchByName: { en: "Search by name, role or department…", hi: "नाम, role या department से खोजें…" },
  noEmployeeMatch: { en: "No employee matches that search.", hi: "इस खोज से कोई employee नहीं मिला।" },
  loadingProfile: { en: "Loading your details…", hi: "आपकी जानकारी लोड हो रही है…" },
  profileLoadFailed: { en: "Could not load your details. Please try again.", hi: "आपकी जानकारी लोड नहीं हुई। फिर कोशिश करें।" },

  // ── Trip header ─────────────────────────────────────────────────
  trip: { en: "Trip", hi: "Trip" },
  startingNewJourney: { en: "Starting a new journey", hi: "नई journey शुरू हो रही है" },
  // "Reset" read as "erase my day" and frightened people into calling a
  // manager. The button has never deleted anything — it only changes where the
  // NEXT trip starts — so it now says so.
  resetJourney: { en: "Start next trip from office", hi: "अगली trip office से शुरू करें" },
  undoReset: { en: "Undo", hi: "वापस लें" },
  undoResetHint: { en: "Started from office by mistake?", hi: "गलती से office से शुरू कर दिया?" },
  resetUndoneMsg: { en: "Undone — your next trip starts from {from} again.", hi: "वापस लिया गया — आपकी अगली trip फिर {from} से शुरू होगी।" },
  startingPoint: { en: "Starting Point", hi: "शुरुआती जगह" },
  destination: { en: "Destination", hi: "मंज़िल" },
  notSelectedYet: { en: "Not selected yet", hi: "अभी चुना नहीं गया" },
  auto: { en: "auto", hi: "auto" },
  carriedOver: { en: "Carried over from your last trip", hi: "आपकी पिछली trip से आगे बढ़ा" },
  todaysDistance: { en: "Today's Distance", hi: "आज की दूरी" },
  todaysConveyance: { en: "Today's Conveyance", hi: "आज का Conveyance" },

  // ── Destination picker ──────────────────────────────────────────
  whereGoing: { en: "Where Are You Going", hi: "आप कहाँ जा रहे हैं" },
  selectLocation: { en: "— Select a location —", hi: "— जगह चुनें —" },
  searchLocations: { en: "Search locations…", hi: "जगह खोजें…" },
  noLocationMatch: { en: "No location matches that search.", hi: "इस खोज से कोई जगह नहीं मिली।" },
  useCurrentGps: { en: "Use Current GPS", hi: "अभी की Location Use करें" },

  // ── GPS panel ────────────────────────────────────────────────────
  gpsHeading: { en: "Use My Current Location", hi: "मेरी अभी की Location Use करें" },
  getMyLocation: { en: "📍 Get My Current Location", hi: "📍 मेरी Location लें" },
  findingLocation: { en: "Finding your location…", hi: "आपकी location ढूँढी जा रही है…" },
  almostReady: { en: "Almost ready… checking your location…", hi: "बस थोड़ी देर… location जाँची जा रही है…" },
  pleaseWait: { en: "Please wait 5–10 seconds.", hi: "कृपया 5–10 सेकंड रुकें।" },
  allowPermissionTitle: { en: "Please allow location permission", hi: "कृपया location की permission दें" },
  allowPermissionBody: { en: "Tap Allow when your phone asks — then press the button below again.", hi: "जब फ़ोन पूछे तो Allow दबाएँ — फिर नीचे वाला बटन फिर से दबाएँ।" },
  gpsUnavailable: { en: "We couldn't find your location. Please move near a window or outside, then try again.", hi: "आपकी location नहीं मिल पाई। कृपया खिड़की के पास या बाहर जाकर फिर कोशिश करें।" },
  browserNoGps: { en: "This phone or browser can't share your location. Please add the location manually.", hi: "यह phone या browser location share नहीं कर सकता। कृपया location खुद डालें।" },
  tryAgain: { en: "Try Again", hi: "फिर कोशिश करें" },
  locationFound: { en: "Location Found", hi: "Location मिल गई" },
  locationVerified: { en: "Location Verified", hi: "Location सही है" },
  awayFrom: { en: "away", hi: "दूर" },
  confirmLocation: { en: "✅ Confirm This Location", hi: "✅ यह Location Confirm करें" },
  saveForNextTime: { en: "Save this place for next time?", hi: "अगली बार के लिए यह जगह save करें?" },
  savedDone: { en: "Saved.", hi: "Save हो गया।" },
  giveItAName: { en: "Give it a name", hi: "इसे एक नाम दें" },
  save: { en: "Save", hi: "Save करें" },

  // ── Step 3: compulsory location verification ─────────────────────
  stepName: { en: "Step 1 · Select Your Name", hi: "Step 1 · अपना नाम चुनें" },
  stepLocation: { en: "Step 2 · Select Location", hi: "Step 2 · जगह चुनें" },
  stepVerify: { en: "Step 3 · Verify Your Location", hi: "Step 3 · अपनी जगह जाँचें" },
  verifyIntro: {
    en: "We need to confirm you are at this location before the visit can be logged.",
    hi: "Visit दर्ज करने से पहले यह पक्का करना ज़रूरी है कि आप इसी जगह पर हैं।",
  },
  gpsWaiting: { en: "Waiting for location…", hi: "Location का इंतज़ार…" },
  gpsRequesting: { en: "Requesting location permission…", hi: "Location की permission माँगी जा रही है…" },
  gpsGetting: { en: "Getting your current location…", hi: "आपकी अभी की location ली जा रही है…" },
  gpsChecking: { en: "Checking your location…", hi: "आपकी location जाँची जा रही है…" },
  gpsVerified: { en: "Location verified", hi: "Location सही पाई गई" },
  gpsVerifiedDetail: {
    en: "You are about {distance} from {name}.",
    hi: "आप {name} से लगभग {distance} दूर हैं।",
  },
  gpsOutsideArea: { en: "You are outside the allowed area", hi: "आप तय इलाके से बाहर हैं" },
  gpsOutsideAreaBody: {
    en: "You are currently outside the allowed location area. Please move closer to {name} and try again.",
    hi: "आप अभी तय इलाके से बाहर हैं। कृपया {name} के पास जाकर फिर कोशिश करें।",
  },
  gpsOutsideAreaDetail: {
    en: "About {distance} away · you must be within {radius}.",
    hi: "लगभग {distance} दूर · आपको {radius} के अंदर होना चाहिए।",
  },
  gpsPermissionRequired: { en: "Location permission is required", hi: "Location की permission ज़रूरी है" },
  gpsPermissionRequiredBody: {
    en: "A visit can only be logged from the location itself, so we need your location. Please allow location access for this site in your browser settings, then try again.",
    hi: "Visit उसी जगह से दर्ज हो सकती है, इसलिए आपकी location चाहिए। कृपया browser settings में इस site के लिए location की अनुमति दें, फिर कोशिश करें।",
  },
  gpsWeakSignal: { en: "Location signal is too weak", hi: "Location का signal बहुत कमज़ोर है" },
  gpsWeakSignalBody: {
    en: "We could not get an accurate enough reading. Please move outside or near a window, then try again.",
    hi: "सही location नहीं मिल पाई। कृपया बाहर या खिड़की के पास जाकर फिर कोशिश करें।",
  },
  gpsNoCoordsForLocation: {
    en: "GPS coordinates are not configured for this location. Please contact the administrator.",
    hi: "इस जगह के लिए GPS coordinates सेट नहीं हैं। कृपया administrator से संपर्क करें।",
  },
  enableLocation: { en: "Enable Location", hi: "Location चालू करें" },
  checkMyLocation: { en: "Check My Location", hi: "मेरी Location जाँचें" },
  checkAgain: { en: "Check Again", hi: "फिर से जाँचें" },
  verifyBeforeLogging: {
    en: "Verify your location above before logging this visit.",
    hi: "यह visit दर्ज करने से पहले ऊपर अपनी location जाँचें।",
  },
  logVerifiedVisit: { en: "Location Verified — Log Visit", hi: "Location सही — Visit दर्ज करें" },

  // ── Connection & offline sync ────────────────────────────────────
  statusOnline: { en: "You're online.", hi: "आप online हैं।" },
  statusOffline: {
    en: "You're offline. Visits can still be saved and will sync automatically.",
    hi: "आप offline हैं। Visits फिर भी save होंगी और internet आने पर अपने आप sync हो जाएँगी।",
  },
  onlineShort: { en: "Online", hi: "Online" },
  offlineShort: { en: "Offline", hi: "Offline" },
  pendingOne: { en: "1 visit waiting to sync", hi: "1 visit sync होना बाकी है" },
  pendingMany: { en: "{n} visits waiting to sync", hi: "{n} visits sync होना बाकी हैं" },
  syncingNow: { en: "Syncing…", hi: "Sync हो रहा है…" },
  syncNow: { en: "Sync now", hi: "अभी sync करें" },
  syncedOk: { en: "Visits synced successfully.", hi: "Visits sync हो गईं।" },
  needsAttentionOne: { en: "1 visit needs your attention", hi: "1 visit पर ध्यान देना है" },
  needsAttentionMany: { en: "{n} visits need your attention", hi: "{n} visits पर ध्यान देना है" },

  // ── Visit save outcomes ──────────────────────────────────────────
  visitLoggedSimple: { en: "Visit logged successfully.", hi: "Visit दर्ज हो गई।" },
  visitSavedOffline: {
    en: "Visit saved. It will sync automatically when internet is available.",
    hi: "Visit save हो गई। Internet आते ही अपने आप sync हो जाएगी।",
  },
  visitSavedWillSync: {
    en: "Visit saved. It will sync automatically.",
    hi: "Visit save हो गई। यह अपने आप sync हो जाएगी।",
  },
  visitCouldNotSave: {
    en: "We couldn't save this visit on your device. Please try again.",
    hi: "यह visit आपके फ़ोन में save नहीं हो पाई। कृपया फिर कोशिश करें।",
  },
  genericRetry: {
    en: "We couldn't complete this action right now. Please try again.",
    hi: "यह काम अभी पूरा नहीं हो पाया। कृपया फिर कोशिश करें।",
  },
  estimateOffline: {
    en: "Distance and fare will be calculated when you're back online.",
    hi: "दूरी और किराया internet आने पर निकाल लिया जाएगा।",
  },
  dismiss: { en: "Dismiss", hi: "हटाएँ" },

  // ── Transport ────────────────────────────────────────────────────
  modeOfTransport: { en: "Mode of Transport", hi: "यात्रा का साधन" },
  bike: { en: "Bike", hi: "Bike" },
  car: { en: "Car", hi: "Car" },
  busMetro: { en: "Bus/Metro", hi: "Bus/Metro" },
  perKm: { en: "/km", hi: "/km" },
  orActual: { en: "or actual", hi: "या actual" },
  actualFare: { en: "Actual Fare (₹) — optional", hi: "असली किराया (₹) — वैकल्पिक" },
  leaveBlankAutoCalc: { en: "Leave blank to auto-calculate by distance", hi: "खाली छोड़ें, दूरी से अपने आप निकल जाएगा" },

  // ── Manual distance ──────────────────────────────────────────────
  enterDistanceManually: { en: "Enter distance manually (if automatic calculation is unavailable)", hi: "दूरी खुद डालें (अगर अपने आप नहीं निकल पा रही)" },
  distanceInKm: { en: "Distance in km", hi: "दूरी (km में)" },

  // ── Preview / submit ─────────────────────────────────────────────
  calculating: { en: "Calculating distance and fare…", hi: "दूरी और किराया निकाला जा रहा है…" },
  distance: { en: "Distance", hi: "दूरी" },
  fare: { en: "Fare", hi: "किराया" },
  manualEntry: { en: "distance entered manually", hi: "दूरी खुद डाली गई" },
  // Shown beside the manual km box so a typed number is a considered choice,
  // not the only figure on the screen.
  weMeasured: { en: "We measured {km} by road for this trip.", hi: "हमने इस trip की सड़क दूरी {km} मापी है।" },
  manualReasonPrompt: {
    en: "That is quite different from the {km} we measured. Please add a short reason — your distance is still used.",
    hi: "यह हमारी मापी हुई {km} से काफ़ी अलग है। कृपया छोटा सा कारण लिखें — आपकी दूरी ही इस्तेमाल होगी।",
  },
  manualReasonLabel: { en: "Reason for the difference", hi: "अंतर का कारण" },
  manualReasonPlaceholder: { en: "e.g. road closed, went via client site", hi: "जैसे: रास्ता बंद था, client site होकर गए" },
  manualReasonRequired: { en: "Please add a short reason for the distance difference.", hi: "कृपया दूरी के अंतर का छोटा सा कारण लिखें।" },
  // Says which kind of number the distance is: measured along the road
  // network, or a straight-line estimate used because routing was unreachable.
  roadDistance: { en: "Road distance", hi: "सड़क दूरी" },
  estimatedDistance: { en: "Estimated (no route)", hi: "अनुमानित (रूट नहीं मिला)" },
  routeUnavailable: {
    en: "The road distance can't be measured right now, so no amount is shown. You can still log this visit — it will be priced with the real road distance as soon as the distance service is back.",
    hi: "अभी सड़क की दूरी नहीं निकल पा रही, इसलिए राशि नहीं दिखाई गई। आप विज़िट फिर भी दर्ज कर सकते हैं — दूरी सेवा वापस आते ही असली सड़क दूरी से राशि जुड़ जाएगी।",
  },
  routeUnavailableManual: {
    en: "Or tick “Enter distance manually” above if you know the distance.",
    hi: "या अगर आपको दूरी पता है तो ऊपर “दूरी खुद डालें” चुनें।",
  },
  retryDistance: { en: "Try again", hi: "फिर से कोशिश करें" },
  gpsFixExpired: {
    en: "Your location check is more than 10 minutes old. Please check your location again before logging.",
    hi: "आपकी लोकेशन जांच 10 मिनट से पुरानी है। दर्ज करने से पहले लोकेशन फिर से जांचें।",
  },
  enterDistanceAbove: { en: "Enter the distance above to see the fare.", hi: "किराया देखने के लिए ऊपर दूरी डालें।" },
  alreadyHere: { en: "You are already at this location — pick a different destination.", hi: "आप पहले से यहीं हैं — कोई और जगह चुनें।" },
  logThisVisit: { en: "Log This Visit", hi: "यह Visit दर्ज करें" },
  loggingInProgress: { en: "Logging…", hi: "दर्ज हो रहा है…" },

  // ── Trip timeline ────────────────────────────────────────────────
  recentTripsToday: { en: "Recent Trips Today", hi: "आज की Trips" },
  journeyRestarted: { en: "Journey was restarted after this trip", hi: "इस trip के बाद journey फिर से शुरू हुई" },
  journeyTotal: { en: "Journey Total", hi: "कुल Journey" },

  // ── Correct a logged distance ─────────────────────────────────────
  correctDistance: { en: "Correct Distance", hi: "दूरी सुधारें" },
  correctDistanceHint: { en: "Is this distance incorrect?", hi: "क्या यह दूरी गलत है?" },
  correctDistanceHelp: { en: "Send a Google Maps screenshot and the correct route distance.", hi: "Google Maps का screenshot और सही route की दूरी भेजें।" },
  correctTripDistance: { en: "Correct Trip Distance", hi: "Trip की दूरी सुधारें" },
  uploadMapScreenshot: { en: "Upload Google Maps Screenshot", hi: "Google Maps का Screenshot Upload करें" },
  chooseScreenshotFirst: { en: "Choose a screenshot first.", hi: "पहले screenshot चुनें।" },
  uploadScreenshotHint: { en: "Upload a Google Maps screenshot that shows the route and distance.", hi: "Google Maps का वह screenshot upload करें जिसमें route और दूरी दिख रही हो।" },
  howMuchGoogleMaps: { en: "What distance does Google Maps show?", hi: "Google Maps में कितनी दूरी दिख रही है?" },
  reviewCorrection: { en: "Review correction", hi: "सुधार जाँचें" },
  recordedDistance: { en: "Recorded", hi: "दर्ज दूरी" },
  submittedDistance: { en: "Submitted", hi: "भेजी गई दूरी" },
  submitCorrection: { en: "Submit Correction", hi: "सुधार भेजें" },
  submittingCorrection: { en: "Submitting…", hi: "भेजा जा रहा है…" },
  correctionSubmitted: { en: "Correction submitted", hi: "सुधार भेज दिया गया" },
  correctionSubmittedHelp: { en: "Your admin will review the screenshot and update the distance.", hi: "आपका admin screenshot जाँचकर दूरी update करेगा।" },
  correctionPending: { en: "Correction pending review", hi: "सुधार जाँच के लिए बाकी है" },
  correctionVerified: { en: "Distance corrected", hi: "दूरी सुधार दी गई" },
  correctionNotApproved: { en: "Correction not approved", hi: "सुधार स्वीकृत नहीं हुआ" },
  viewScreenshot: { en: "View screenshot", hi: "Screenshot देखें" },
  previouslyVerifiedRoute: { en: "Previously Verified Route", hi: "पहले से सत्यापित मार्ग" },
  verifiedDistance: { en: "Verified Distance", hi: "सत्यापित दूरी" },
  verifiedRouteDistanceSource: { en: "Verified route", hi: "सत्यापित मार्ग" },
  routeVerifiedMatches: { en: "Matches verified route distance (no correction needed)", hi: "सत्यापित मार्ग दूरी से मेल खाता है (सुधार की आवश्यकता नहीं)" },
  distanceDiscrepancyWarning: { en: "Distance discrepancy detected", hi: "दूरी में अंतर पाया गया" },
  verifiedRouteAutoApplied: { en: "Distance automatically corrected from {submitted} km to verified {verified} km. No correction request is needed.", hi: "दूरी अपने-आप {submitted} km से सत्यापित {verified} km कर दी गई। सुधार अनुरोध भेजने की आवश्यकता नहीं है।" },
  correctionReasonOptional: { en: "Reason for correction (optional)", hi: "सुधार का कारण (वैकल्पिक)" },
  correctionReasonPlaceholder: { en: "e.g. Detour due to road construction, client detour", hi: "उदा. सड़क बंद होने से चक्कर, ग्राहक से मिलना" },

  // ── Misc expenses ────────────────────────────────────────────────
  employee: { en: "Employee", hi: "कर्मचारी" },
  addExpense: { en: "Add Expense", hi: "खर्चा जोड़ें" },
  noExpensesRecorded: { en: "No miscellaneous expenses recorded.", hi: "कोई अन्य खर्चा दर्ज नहीं है।" },
  miscTotal: { en: "Miscellaneous Total", hi: "कुल अन्य खर्चा" },
  newExpense: { en: "New expense", hi: "नया खर्चा" },
  editExpense: { en: "Edit expense", hi: "खर्चा बदलें" },
  category: { en: "Category", hi: "Category" },
  date: { en: "Date", hi: "तारीख" },
  customCategory: { en: "Custom Category", hi: "अपनी Category" },
  enterCategory: { en: "Enter category", hi: "Category लिखें" },
  amount: { en: "Amount (₹)", hi: "राशि (₹)" },
  description: { en: "Description", hi: "विवरण" },
  optional: { en: "Optional", hi: "वैकल्पिक" },
  notes: { en: "Notes", hi: "Notes" },
  billAttachment: { en: "Bill / Attachment", hi: "Bill / फ़ोटो" },
  saveChanges: { en: "Save Changes", hi: "बदलाव Save करें" },
  cancel: { en: "Cancel", hi: "रद्द करें" },

  // ── Today's Summary (page.tsx) ───────────────────────────────────
  selectNameToSeeTrips: { en: "Select your name above to see your trips and expenses for today.", hi: "आज की trips और खर्चे देखने के लिए ऊपर अपना नाम चुनें।" },
  selectNameToSeeMonth: { en: "Select your name above to see your trips and expenses for this month.", hi: "इस महीने की trips और खर्चे देखने के लिए ऊपर अपना नाम चुनें।" },
  noActivityToday: { en: "No activity logged today yet.", hi: "आज अभी तक कुछ दर्ज नहीं हुआ।" },
  noActivityThisMonth: { en: "No activity logged this month yet.", hi: "इस महीने अभी तक कुछ दर्ज नहीं हुआ।" },
  monthTotal: { en: "Month total", hi: "महीने का कुल" },
  conveyanceLabel: { en: "Conveyance", hi: "Conveyance" },
  /** The cumulative distance for the selected employee's current day. */
  runningTotal: { en: "Total today", hi: "आज का कुल" },
  dayMapLabel: { en: "Map of today's stops, in order", hi: "आज की जगहों का नक्शा, क्रम में" },
  dayMapCaption: { en: "Stops are numbered in trip order. Lines show the stop sequence, not the road route.", hi: "जगहों पर trip के क्रम में नंबर दिए गए हैं। रेखाएँ जगहों का क्रम दिखाती हैं, सड़क का रास्ता नहीं।" },
  dayMapUnavailable: { en: "A map will appear when location coordinates are available for today's trips.", hi: "आज की trips के लिए location coordinates उपलब्ध होने पर नक्शा दिखाई देगा।" },
  datedDayMapLabel: { en: "Map of this day's stops, in order", hi: "इस दिन की जगहों का नक्शा, क्रम में" },
  // Asked when the starting point sits far from where the last logged trip
  // ended — nearly always a restart tapped by accident.
  originLooksWrong: {
    en: "This trip starts from {from}, but your last trip ended about {distance} away. Is that right?",
    hi: "यह trip {from} से शुरू हो रही है, पर आपकी पिछली trip लगभग {distance} दूर खत्म हुई थी। क्या यह सही है?",
  },
  totalConveyanceLabel: { en: "Total Conveyance", hi: "कुल Conveyance" },
  miscellaneousLabel: { en: "Miscellaneous", hi: "अन्य खर्चे" },
  totalMiscLabel: { en: "Total Miscellaneous", hi: "कुल अन्य खर्चे" },
  grandTotal: { en: "Grand Total", hi: "कुल जोड़" },

  // ── Validation & status messages ─────────────────────────────────
  selectNameContinue: { en: "Select your name to continue.", hi: "जारी रखने के लिए अपना नाम चुनें।" },
  chooseDestination: { en: "Choose where you are going.", hi: "आप कहाँ जा रहे हैं, यह चुनें।" },
  enterDistanceValid: { en: "Enter the distance in km (a number greater than 0).", hi: "दूरी km में डालें (0 से बड़ी संख्या)।" },
  enterValidFare: { en: "Enter a valid fare amount, or leave it blank.", hi: "सही किराया डालें, या खाली छोड़ दें।" },
  tripLoggedMsg: { en: "Trip {n} logged · {from} → {to} · {km} · {amount}.", hi: "Trip {n} दर्ज हुई · {from} → {to} · {km} · {amount}।" },
  confirmResetJourney: { en: "Restart the journey? Your next trip will start from your usual starting point again. Trips already logged are kept.", hi: "Journey फिर से शुरू करें? आपकी अगली trip फिर से आपकी सामान्य जगह से शुरू होगी। पहले से दर्ज trips नहीं हटेंगी।" },
  journeyRestartedMsg: { en: "Journey restarted — your next trip starts from {from}.", hi: "Journey फिर से शुरू हुई — आपकी अगली trip {from} से शुरू होगी।" },
  savedLocationLabel: { en: "Saved location", hi: "Saved location" },
  selectedSiteLabel: { en: "Selected site", hi: "चुनी हुई site" },
  newLocationDefault: { en: "New location", hi: "नई जगह" },
  clearGpsDestination: { en: "Clear GPS destination", hi: "GPS destination हटाएँ" },

  // ── Misc expenses (extra) ────────────────────────────────────────
  tryAgainLower: { en: "Try again", hi: "फिर कोशिश करें" },
  loadingExpenses: { en: "Loading expenses", hi: "खर्चे लोड हो रहे हैं" },
  editAria: { en: "Edit", hi: "बदलें" },
  confirmDeleteAria: { en: "Confirm delete", hi: "हटाना confirm करें" },
  cancelAria: { en: "Cancel", hi: "रद्द करें" },
  deleteAria: { en: "Delete", hi: "हटाएँ" },
  enterAmountPositive: { en: "Enter an amount greater than ₹0.", hi: "₹0 से ज़्यादा राशि डालें।" },
  amountTooLarge: { en: "That amount looks too large — please check it.", hi: "यह राशि बहुत बड़ी लग रही है — कृपया जाँच लें।" },
  enterCustomCategoryError: { en: "Enter a custom category for “Other”.", hi: "“Other” के लिए category लिखें।" },
  chooseValidDate: { en: "Choose a valid date.", hi: "सही तारीख चुनें।" },
  dateNotFuture: { en: "The date cannot be in the future.", hi: "तारीख आने वाले समय की नहीं हो सकती।" },
  billDisabledNote: { en: "Bill attachments are currently disabled. The expense will still be saved.", hi: "Bill attach करना अभी बंद है। खर्चा फिर भी save हो जाएगा।" },
  billAttached: { en: "Bill attached", hi: "Bill लगा है" },
  proofFilesLimit: { en: "Attach up to {count} proof images or files per expense.", hi: "हर खर्चे के साथ ज़्यादा से ज़्यादा {count} proof image या file जोड़ें।" },
  addProofFile: { en: "Add another proof image or file", hi: "एक और proof image या file जोड़ें" },
  finishProofUpload: { en: "Wait for each proof file to finish uploading, or remove it.", hi: "हर proof file का upload पूरा होने दें या उसे हटा दें।" },
  replaceLabel: { en: "Replace", hi: "बदलें" },
  removeLabel: { en: "Remove", hi: "हटाएँ" },
  keepExistingBill: { en: "Keep existing bill instead", hi: "पुराना bill ही रखें" },
  enterCategoryPlaceholder: { en: "Enter category", hi: "Category लिखें" },

  // ── Bill upload box ───────────────────────────────────────────────
  browseOrDrag: { en: "Browse", hi: "चुनें" },
  browseOrDragSuffix: { en: "or drag & drop a bill", hi: "या bill drag & drop करें" },
  billTypesHint: { en: "PDF, PNG, JPG, JPEG, WEBP · max {mb} MB", hi: "PDF, PNG, JPG, JPEG, WEBP · ज़्यादा से ज़्यादा {mb} MB" },
  uploading: { en: "Uploading…", hi: "Upload हो रहा है…" },
  uploadedDone: { en: "Uploaded ✓", hi: "Upload हो गया ✓" },
  retry: { en: "Retry", hi: "फिर कोशिश करें" },
  removeAttachment: { en: "Remove attachment", hi: "Attachment हटाएँ" },
  fileEmpty: { en: "The selected file is empty.", hi: "चुनी हुई file खाली है।" },
  fileTooLarge: { en: "File too large (max {mb} MB).", hi: "File बहुत बड़ी है (ज़्यादा से ज़्यादा {mb} MB)।" },
  fileUnsupportedType: { en: "Unsupported type. Allowed: PDF, PNG, JPG, JPEG, WEBP.", hi: "यह type सही नहीं है। सही types: PDF, PNG, JPG, JPEG, WEBP." },
  uploadFailed: { en: "Upload failed ({status}).", hi: "Upload नहीं हो पाया ({status})।" },
  uploadNetworkError: { en: "Network error during upload.", hi: "Upload के दौरान network में गड़बड़ी हुई।" },
  uploadCancelled: { en: "Upload cancelled.", hi: "Upload रद्द हो गया।" },
  uploadTimedOut: { en: "Upload timed out.", hi: "Upload का समय खत्म हो गया।" },

  // ── Bill actions (view / download) ──────────────────────────────
  viewBill: { en: "View bill", hi: "Bill देखें" },
  view: { en: "View", hi: "देखें" },
  downloadBill: { en: "Download bill", hi: "Bill download करें" },
  download: { en: "Download", hi: "Download करें" },

  // ── Journey bill (per-leg attach) ────────────────────────────────
  addBill: { en: "Add bill", hi: "Bill जोड़ें" },
  removeBill: { en: "Remove bill", hi: "Bill हटाएँ" },
} as const;

export type DictKey = keyof typeof DICT;

/** Look up one string, substituting any `{placeholder}` values given. */
export function t(lang: Lang, key: DictKey, vars?: Record<string, string>): string {
  const entry = DICT[key] as { en?: string; hi?: string } | undefined;
  // Server actions, stale dev bundles, and persisted UI state can sometimes
  // deliver a key from a different dictionary version. Render a readable
  // fallback instead of taking down the whole page during hydration.
  let text = entry?.[lang] ?? entry?.en ?? String(key ?? "Translation unavailable");
  if (vars) {
    for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, v);
  }
  return text;
}
