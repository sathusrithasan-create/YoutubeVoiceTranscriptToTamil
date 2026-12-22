import type { UILanguage } from '../types';

export const UI_COPY: Record<
  UILanguage,
  {
    brandTitle: string;
    brandSubtitle: string;
    nav: {
      dashboard: string;
      newTranslation: string;
      liveTranslation: string;
      history: string;
      settings: string;
      help: string;
    };
    actions: {
      newTranslation: string;
      startTranslation: string;
      open: string;
      rename: string;
      delete: string;
      save: string;
      cancel: string;
      copyAllTamil: string;
      copySelected: string;
      exportMenu: string;
      pause: string;
      resume: string;
      stop: string;
      startLive: string;
      saveTranscript: string;
      retry: string;
    };
    dashboard: {
      title: string;
      subtitle: string;
      totalVideos: string;
      totalDuration: string;
      avgCoverage: string;
      activeJobs: string;
      recentTranslations: string;
      emptyRecent: string;
      quickActions: string;
    };
    newPage: {
      title: string;
      subtitle: string;
      tabYoutube: string;
      tabMedia: string;
      tabSubtitle: string;
      youtubePlaceholder: string;
      validateUrl: string;
      dropTitle: string;
      dropSubtitle: string;
      optionsTitle: string;
      musicRemoval: string;
      noiseReduction: string;
      speakerId: string;
      advancedVerification: string;
      tamilStyle: string;
    };
    livePage: {
      title: string;
      subtitle: string;
      sourceMic: string;
      sourceTab: string;
      latencyLabel: string;
      tamilStream: string;
      originalStream: string;
      browserNotice: string;
    };
    resultsPage: {
      title: string;
      searchPlaceholder: string;
      verificationReport: string;
      audioComparison: string;
      originalAudio: string;
      cleanedAudio: string;
      editHint: string;
    };
    historyPage: {
      title: string;
      subtitle: string;
      searchPlaceholder: string;
      empty: string;
    };
    settingsPage: {
      title: string;
      subtitle: string;
      savedNotice: string;
    };
    helpPage: {
      title: string;
      subtitle: string;
    };
  }
> = {
  en: {
    brandTitle: 'Tamil Voice AI',
    brandSubtitle: 'Any Language. One Tamil Translation.',
    nav: {
      dashboard: 'Dashboard',
      newTranslation: 'New Translation',
      liveTranslation: 'Live Translation',
      history: 'Translation History',
      settings: 'Settings',
      help: 'Help',
    },
    actions: {
      newTranslation: 'New Translation',
      startTranslation: 'Start Translation',
      open: 'Open',
      rename: 'Rename',
      delete: 'Delete',
      save: 'Save',
      cancel: 'Cancel',
      copyAllTamil: 'Copy All Tamil',
      copySelected: 'Copy Selected',
      exportMenu: 'Export',
      pause: 'Pause',
      resume: 'Resume',
      stop: 'Stop',
      startLive: 'Start Live Capture',
      saveTranscript: 'Save to History',
      retry: 'Retry',
    },
    dashboard: {
      title: 'Translation Workspace',
      subtitle: 'Complete, unshortened multilingual-to-Tamil transcription and multi-pass verification.',
      totalVideos: 'Processed Media',
      totalDuration: 'Translated Duration',
      avgCoverage: 'Avg. Speech Coverage',
      activeJobs: 'Active Jobs',
      recentTranslations: 'Recent Translations',
      emptyRecent: 'No translations yet. Upload media, import subtitles, or validate a YouTube link to begin.',
      quickActions: 'Quick Start',
    },
    newPage: {
      title: 'New Tamil Translation',
      subtitle: 'Upload authorized video/audio, import SRT/VTT subtitles, or preview an official YouTube video.',
      tabYoutube: 'YouTube URL',
      tabMedia: 'Video / Audio Upload',
      tabSubtitle: 'Import SRT / VTT',
      youtubePlaceholder: 'https://www.youtube.com/watch?v=...',
      validateUrl: 'Validate & Preview',
      dropTitle: 'Drop video, audio, or subtitle file here',
      dropSubtitle: 'Supports MP4, MKV, MOV, AVI, MP3, WAV, M4A, WebM, SRT, VTT',
      optionsTitle: 'Audio & Verification Pipeline',
      musicRemoval: 'Background Music Removal',
      noiseReduction: 'Noise Reduction',
      speakerId: 'Speaker Identification',
      advancedVerification: '6-Pass AI Verification',
      tamilStyle: 'Tamil Style',
    },
    livePage: {
      title: 'Live Tamil Translation',
      subtitle: 'Near-real-time speech capture over WebSocket with dynamic Tamil subtitles and actual latency.',
      sourceMic: 'Microphone Input',
      sourceTab: 'Authorized Tab / Screen Audio',
      latencyLabel: 'Measured Latency',
      tamilStream: 'Live Tamil Subtitles',
      originalStream: 'Original-Language Transcript',
      browserNotice:
        'Embedded YouTube iframes do not expose raw audio streams due to browser security and YouTube ToS. Use Microphone input or Authorized Tab Audio sharing instead.',
    },
    resultsPage: {
      title: 'Translation Results',
      searchPlaceholder: 'Search original or Tamil transcript...',
      verificationReport: '6-Pass Verification Report',
      audioComparison: 'Audio Verification Player',
      originalAudio: 'Original Audio',
      cleanedAudio: 'Cleaned Speech Audio',
      editHint: 'Click any Tamil segment to edit inline.',
    },
    historyPage: {
      title: 'Translation History',
      subtitle: 'Manage saved translations stored in local SQLite and browser IndexedDB cache.',
      searchPlaceholder: 'Filter by title or language...',
      empty: 'No matching translations found.',
    },
    settingsPage: {
      title: 'Workspace Settings',
      subtitle: 'Configure speech models, Tamil terminology style, audio quality, theme, and retention.',
      savedNotice: 'Settings saved to local database.',
    },
    helpPage: {
      title: 'Architecture, Guides & Deployment',
      subtitle: 'System capabilities, 6-pass verification rules, Python Demucs/Whisper worker, and installation guides.',
    },
  },
  ta: {
    brandTitle: 'Tamil Voice AI',
    brandSubtitle: 'எந்த மொழியிலும் பேச்சு. முழுமையான தமிழ் மொழிபெயர்ப்பு.',
    nav: {
      dashboard: 'முகப்புப் பலகம்',
      newTranslation: 'புதிய மொழிபெயர்ப்பு',
      liveTranslation: 'நேரலை மொழிபெயர்ப்பு',
      history: 'மொழிபெயர்ப்பு வரலாறு',
      settings: 'அமைப்புகள்',
      help: 'உதவி',
    },
    actions: {
      newTranslation: 'புதிய மொழிபெயர்ப்பு',
      startTranslation: 'மொழிபெயர்ப்பைத் தொடங்கு',
      open: 'திற',
      rename: 'பெயர் மாற்று',
      delete: 'நீக்கு',
      save: 'சேமி',
      cancel: 'ரத்து செய்',
      copyAllTamil: 'முழு தமிழையும் நகலெடு',
      copySelected: 'தேர்ந்ததை நகலெடு',
      exportMenu: 'ஏற்றுமதி',
      pause: 'இடைநிறுத்து',
      resume: 'தொடர்',
      stop: 'நிறுத்து',
      startLive: 'நேரலையைத் தொடங்கு',
      saveTranscript: 'வரலாற்றில் சேமி',
      retry: 'மீண்டும் முயற்சி செய்',
    },
    dashboard: {
      title: 'மொழிபெயர்ப்பு பணியிடம்',
      subtitle: 'சுருக்கமில்லாத, முழுமையான பன்மொழி-தமிழ் பேச்சு மாற்றம் மற்றும் பல-நிலை AI சரிபார்ப்பு.',
      totalVideos: 'செயலாக்கப்பட்ட ஊடகங்கள்',
      totalDuration: 'மொழிபெயர்த்த கால அளவு',
      avgCoverage: 'சராசரி பேச்சு உள்ளடக்கம்',
      activeJobs: 'செயலில் உள்ள பணிகள்',
      recentTranslations: 'சமீபத்திய மொழிபெயர்ப்புகள்',
      emptyRecent: 'மொழிபெயர்ப்புகள் இன்னும் இல்லை. தொடங்க வீடியோ, ஆடியோ அல்லது வசனக் கோப்பைப் பதிவேற்றவும்.',
      quickActions: 'விரைவு தொடக்கம்',
    },
    newPage: {
      title: 'புதிய தமிழ் மொழிபெயர்ப்பு',
      subtitle: 'அங்கீகரிக்கப்பட்ட வீடியோ/ஆடியோ பதிவேற்றவும், SRT/VTT இறக்குமதி செய்யவும் அல்லது YouTube இணைப்பைச் சரிபார்க்கவும்.',
      tabYoutube: 'YouTube இணைப்பு',
      tabMedia: 'வீடியோ / ஆடியோ பதிவேற்றம்',
      tabSubtitle: 'SRT / VTT இறக்குமதி',
      youtubePlaceholder: 'https://www.youtube.com/watch?v=...',
      validateUrl: 'சரிபார்த்து முன்னோட்டமிடு',
      dropTitle: 'வீடியோ, ஆடியோ அல்லது வசனக் கோப்பை இங்கே இடவும்',
      dropSubtitle: 'MP4, MKV, MOV, AVI, MP3, WAV, M4A, WebM, SRT, VTT கோப்புகள் ஆதரிக்கப்படுகின்றன',
      optionsTitle: 'ஆடியோ மற்றும் சரிபார்ப்பு அமைப்புகள்',
      musicRemoval: 'பின்னணி இசை குறைப்பு',
      noiseReduction: 'இரைச்சல் குறைப்பு',
      speakerId: 'பேச்சாளர் அடையாளம்',
      advancedVerification: '6-நிலை AI சரிபார்ப்பு',
      tamilStyle: 'தமிழ் நடை',
    },
    livePage: {
      title: 'நேரலை தமிழ் மொழிபெயர்ப்பு',
      subtitle: 'WebSocket வழியாக உடனுக்குடன் பேச்சைக் கைப்பற்றி தமிழ் வசனங்களாகக் காட்சிப்படுத்தும் வசதி.',
      sourceMic: 'ஒலிவாங்கி (Microphone)',
      sourceTab: 'அங்கீகரிக்கப்பட்ட உலாவித் தாவல் ஆடியோ',
      latencyLabel: 'அளவிடப்பட்ட தாமதம்',
      tamilStream: 'நேரலை தமிழ் வசனங்கள்',
      originalStream: 'மூல மொழி உரை',
      browserNotice:
        'உலாவி பாதுகாப்பு மற்றும் YouTube விதிமுறைகள் காரணமாக உட்பொதிக்கப்பட்ட YouTube பிளேயரிலிருந்து நேரடி ஆடியோவை எடுக்க முடியாது. ஒலிவாங்கி அல்லது அங்கீகரிக்கப்பட்ட தாவல் ஆடியோவைப் பயன்படுத்தவும்.',
    },
    resultsPage: {
      title: 'மொழிபெயர்ப்பு முடிவுகள்',
      searchPlaceholder: 'மூல உரை அல்லது தமிழ் உரையில் தேடு...',
      verificationReport: '6-நிலை சரிபார்ப்பு அறிக்கை',
      audioComparison: 'ஆடியோ சரிபார்ப்பு பிளேயர்',
      originalAudio: 'மூல ஆடியோ',
      cleanedAudio: 'சுத்திகரிக்கப்பட்ட பேச்சு ஆடியோ',
      editHint: 'திருத்த எந்தத் தமிழ் பகுதியையும் கிளிக் செய்யவும்.',
    },
    historyPage: {
      title: 'மொழிபெயர்ப்பு வரலாறு',
      subtitle: 'உள்ளூர் SQLite மற்றும் உலாவி IndexedDB சேமிப்பகத்தில் உள்ள மொழிபெயர்ப்புகளை நிர்வகிக்கவும்.',
      searchPlaceholder: 'தலைப்பு அல்லது மொழி மூலம் தேடு...',
      empty: 'பொருத்தமான மொழிபெயர்ப்புகள் எதுவும் கிடைக்கவில்லை.',
    },
    settingsPage: {
      title: 'பணியிட அமைப்புகள்',
      subtitle: 'பேச்சு மாதிரிகள், தமிழ் நடை, ஆடியோ தரம், தீம் மற்றும் சேமிப்பக விதிகளை அமைக்கவும்.',
      savedNotice: 'அமைப்புகள் தரவுத்தளத்தில் சேமிக்கப்பட்டன.',
    },
    helpPage: {
      title: 'கட்டமைப்பு, வழிகாட்டிகள் & நிறுவுதல்',
      subtitle: 'கணினி திறன்கள், 6-நிலை சரிபார்ப்பு, Python Demucs/Whisper சேவையகம் மற்றும் நிறுவல் வழிமுறைகள்.',
    },
  },
};

export const BILINGUAL_ERRORS = {
  INVALID_YOUTUBE_URL: {
    code: 'INVALID_YOUTUBE_URL',
    en: 'Invalid YouTube URL. Please enter an official youtube.com or youtu.be video link.',
    ta: 'தவறான YouTube இணைப்பு. சரியான youtube.com அல்லது youtu.be வீடியோ இணைப்பை உள்ளிடவும்.',
    recoverable: true,
  },
  YOUTUBE_UNAVAILABLE: {
    code: 'YOUTUBE_UNAVAILABLE',
    en: 'This YouTube video is private, unauthorized, or unavailable via official metadata access.',
    ta: 'இந்த YouTube வீடியோ தனிப்பட்டது, அங்கீகரிக்கப்படாதது அல்லது கிடைக்கவில்லை.',
    recoverable: true,
  },
  UNSUPPORTED_FORMAT: {
    code: 'UNSUPPORTED_FORMAT',
    en: 'Unsupported file format. Please upload MP4, MKV, MOV, AVI, MP3, WAV, M4A, WebM, SRT, or VTT.',
    ta: 'ஆதரிக்கப்படாத கோப்பு வடிவம். MP4, MKV, MOV, AVI, MP3, WAV, M4A, WebM, SRT அல்லது VTT கோப்பைப் பதிவேற்றவும்.',
    recoverable: true,
  },
  MISSING_AUDIO_TRACK: {
    code: 'MISSING_AUDIO_TRACK',
    en: 'No audio track was detected in this file. Please upload a file containing spoken audio.',
    ta: 'இந்தக் கோப்பில் ஆடியோ தடம் (Audio Track) எதுவும் கண்டறியப்படவில்லை. பேச்சு கொண்ட கோப்பைப் பதிவேற்றவும்.',
    recoverable: true,
  },
  MISSING_API_KEY: {
    code: 'MISSING_API_KEY',
    en: 'Server Gemini API key is not configured. Configure GEMINI_API_KEY on the server or Secrets panel.',
    ta: 'சேவையகத்தில் Gemini API விசை அமைக்கப்படவில்லை. சேவையகச் சூழலில் GEMINI_API_KEY அமைக்கவும்.',
    recoverable: true,
  },
  QUOTA_EXCEEDED: {
    code: 'QUOTA_EXCEEDED',
    en: 'AI API rate limit or quota exceeded. Wait briefly and retry, or upgrade API quota.',
    ta: 'AI API வரம்பு முடிந்துவிட்டது. சிறிது நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.',
    recoverable: true,
  },
  AUDIO_PROCESSING_FAILED: {
    code: 'AUDIO_PROCESSING_FAILED',
    en: 'FFmpeg audio extraction or vocal cleaning failed. Verify the media file is not corrupted.',
    ta: 'FFmpeg ஆடியோ பிரித்தெடுத்தல் அல்லது இசை குறைப்பு தோல்வியடைந்தது. கோப்பு சேதமடையவில்லை என்பதைச் சரிபார்க்கவும்.',
    recoverable: true,
  },
  TRANSLATION_FAILED: {
    code: 'TRANSLATION_FAILED',
    en: 'Tamil translation step failed. Your checkpoint was saved and you can retry.',
    ta: 'தமிழ் மொழிபெயர்ப்பு நிலை தோல்வியடைந்தது. உங்கள் நிலை சேமிக்கப்பட்டுள்ளது; மீண்டும் முயற்சிக்கலாம்.',
    recoverable: true,
  },
  NETWORK_ERROR: {
    code: 'NETWORK_ERROR',
    en: 'Network connection interrupted while contacting the server. Please check your connection and retry.',
    ta: 'சேவையகத்துடன் தொடர்பு கொள்ளும்போது இணைய இணைப்பு துண்டிக்கப்பட்டது. மீண்டும் முயற்சிக்கவும்.',
    recoverable: true,
  },
  FILE_TOO_LARGE: {
    code: 'FILE_TOO_LARGE',
    en: 'File exceeds the configured upload size limit. Split the media or raise MAX_UPLOAD_MB on the server.',
    ta: 'கோப்பு அனுமதிக்கப்பட்ட அளவை விடப் பெரியது. கோப்பைப் பிரித்து அல்லது சேவையக அளவை உயர்த்தி முயற்சிக்கவும்.',
    recoverable: true,
  },
} as const;
