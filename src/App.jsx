import React, { useState, useEffect } from "react";
import {
  Music,
  Download,
  CheckCircle2,
  AlertCircle,
  Clock,
  Disc,
  ExternalLink,
  Sparkles,
  Layers,
  ShieldCheck,
  Zap,
  Radio,
  FileAudio,
  Trash2,
  RefreshCw,
  Copy,
  Check,
  Cloud,
  Folder,
  LogOut,
  ListMusic,
} from "lucide-react";
import confetti from "canvas-confetti";
import { API_BASE_URL, GOOGLE_CLIENT_ID } from "./config";

export default function App() {
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState("LOSSLESS");
  const [embedLyrics, setEmbedLyrics] = useState(true);

  // States
  const [backendOnline, setBackendOnline] = useState(null);
  const [isLoadingInfo, setIsLoadingInfo] = useState(false);
  const [trackInfo, setTrackInfo] = useState(null);
  const [error, setError] = useState(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadStep, setDownloadStep] = useState("");
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [history, setHistory] = useState([]);
  const [copied, setCopied] = useState(false);

  // Google Drive Cloud Upload States
  const [saveTarget, setSaveTarget] = useState("device"); // "device" | "drive"
  const [driveToken, setDriveToken] = useState(() => {
    try {
      return sessionStorage.getItem("spotiflac_gdrive_token") || null;
    } catch {
      return null;
    }
  });
  const [driveResult, setDriveResult] = useState(null);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);

  // Autonomous Cloud Background Job State
  const [activeJob, setActiveJob] = useState(null);

  const connectGoogleDrive = () => {
    if (!window.google?.accounts?.oauth2) {
      setError("Google authentication service is initializing. Please try again in a moment.");
      return;
    }
    setIsConnectingDrive(true);
    setError(null);
    try {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: "https://www.googleapis.com/auth/drive.file",
        callback: (response) => {
          setIsConnectingDrive(false);
          if (response.error) {
            setError(`Google Drive login notice: ${response.error}`);
            return;
          }
          if (response.access_token) {
            setDriveToken(response.access_token);
            try {
              sessionStorage.setItem("spotiflac_gdrive_token", response.access_token);
            } catch {}
            setSaveTarget("drive");
          }
        },
      });
      client.requestAccessToken({ prompt: "" });
    } catch (err) {
      setIsConnectingDrive(false);
      setError(`Google Drive connection error: ${err.message}`);
    }
  };

  const disconnectGoogleDrive = () => {
    setDriveToken(null);
    setDriveResult(null);
    try {
      sessionStorage.removeItem("spotiflac_gdrive_token");
    } catch {}
    setSaveTarget("device");
  };

  const clearActiveJob = () => {
    setActiveJob(null);
    setDownloadSuccess(false);
    try {
      localStorage.removeItem("spotiflac_active_job_id");
      localStorage.removeItem("spotiflac_pending_job_config");
    } catch {}
  };

  const attemptAutoResume = async (pendingConfig) => {
    if (!pendingConfig || !pendingConfig.url || !driveToken) return false;

    const retryCountKey = `spotiflac_retry_${encodeURIComponent(pendingConfig.url)}`;
    const currentRetries = parseInt(sessionStorage.getItem(retryCountKey) || "0", 10);
    if (currentRetries >= 3) {
      console.warn("[AutoResume] Max auto-resume attempts reached.");
      return false;
    }
    sessionStorage.setItem(retryCountKey, (currentRetries + 1).toString());

    try {
      console.log(`[AutoResume] Attempting automatic resume for ${pendingConfig.url} (retry ${currentRetries + 1}/3)...`);
      const response = await fetch(`${API_BASE_URL}/api/jobs/save-to-drive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: pendingConfig.url,
          quality: pendingConfig.quality || "LOSSLESS",
          embed_lyrics: pendingConfig.embed_lyrics ?? true,
          access_token: driveToken,
        }),
      });

      if (response.ok) {
        const newJob = await response.json();
        setActiveJob(newJob);
        try {
          localStorage.setItem("spotiflac_active_job_id", newJob.job_id);
        } catch {}
        return true;
      }
    } catch (e) {
      console.warn("[AutoResume] Failed to auto-resume:", e);
    }
    return false;
  };

  const handleResumeJob = async () => {
    const configStr = localStorage.getItem("spotiflac_pending_job_config");
    let config = null;
    try {
      config = configStr ? JSON.parse(configStr) : null;
    } catch {}

    const resumeUrl = config?.url || activeJob?.url || url;
    if (!resumeUrl) return;

    if (!driveToken) {
      connectGoogleDrive();
      return;
    }

    setIsDownloading(true);
    setDownloadStep("Checking Google Drive and resuming unfinished tracks...");
    setError(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/jobs/save-to-drive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: resumeUrl.trim(),
          quality: config?.quality || quality,
          embed_lyrics: config?.embed_lyrics ?? embedLyrics,
          access_token: driveToken,
        }),
      });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.detail || "Failed to resume cloud job.");
      }

      const jobData = await response.json();
      setActiveJob(jobData);
      try {
        localStorage.setItem("spotiflac_active_job_id", jobData.job_id);
      } catch {}
    } catch (e) {
      setError(e.message || "Failed to resume job.");
    } finally {
      setIsDownloading(false);
      setDownloadStep("");
    }
  };

  // Load history from localStorage and restore or auto-resume background job
  useEffect(() => {
    try {
      const saved = localStorage.getItem("spotiflac_history");
      if (saved) setHistory(JSON.parse(saved));
    } catch {}

    const savedJobId = localStorage.getItem("spotiflac_active_job_id");
    if (savedJobId) {
      fetch(`${API_BASE_URL}/api/jobs/${savedJobId}`)
        .then(async (r) => {
          if (r.ok) return r.json();
          if (r.status === 404) {
            localStorage.removeItem("spotiflac_active_job_id");
            const pendingConfigStr = localStorage.getItem("spotiflac_pending_job_config");
            let pendingConfig = null;
            try {
              pendingConfig = pendingConfigStr ? JSON.parse(pendingConfigStr) : null;
            } catch {}
            if (pendingConfig && driveToken) {
              await attemptAutoResume(pendingConfig);
            }
          }
          return null;
        })
        .then((data) => {
          if (data && data.job_id) {
            setActiveJob(data);
            if (data.status === "completed") {
              setDownloadSuccess(true);
              try {
                localStorage.removeItem("spotiflac_pending_job_config");
              } catch {}
            }
          }
        })
        .catch(() => {});
    }
  }, [driveToken]);

  // Poll active background job until completion
  useEffect(() => {
    if (!activeJob || !activeJob.job_id) return;
    if (activeJob.status === "completed" || activeJob.status === "failed") return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/jobs/${activeJob.job_id}`);
        if (res.ok) {
          const jobData = await res.json();
          setActiveJob(jobData);
          if (jobData.status === "completed") {
            try {
              localStorage.removeItem("spotiflac_pending_job_config");
            } catch {}
            confetti({
              particleCount: 90,
              spread: 80,
              origin: { y: 0.6 },
              colors: ["#1DB954", "#4285F4", "#FBBC05", "#34A853"],
            });
            setDownloadSuccess(true);
          }
        } else if (res.status === 404) {
          // If server redeployed or restarted, attempt auto-resume
          const pendingConfigStr = localStorage.getItem("spotiflac_pending_job_config");
          let pendingConfig = null;
          try {
            pendingConfig = pendingConfigStr ? JSON.parse(pendingConfigStr) : null;
          } catch {}

          if (pendingConfig && driveToken) {
            const resumed = await attemptAutoResume(pendingConfig);
            if (resumed) return;
          }

          localStorage.removeItem("spotiflac_active_job_id");
          setActiveJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: "failed",
                  error:
                    "Server refreshed or connection was interrupted. Click 'Resume Transfer' to continue seamlessly from where it left off.",
                }
              : null
          );
        }
      } catch (err) {
        console.warn("Job poll error:", err);
      }
    }, 2500);

    return () => clearInterval(interval);
  }, [activeJob?.job_id, activeJob?.status, driveToken]);

  // Check backend health on mount
  useEffect(() => {
    checkHealth();
  }, []);

  const checkHealth = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/health`, { method: "GET" });
      if (res.ok) {
        setBackendOnline(true);
      } else {
        setBackendOnline(false);
      }
    } catch {
      setBackendOnline(false);
    }
  };

  // Auto-fetch track or collection info when valid Spotify URL is pasted
  useEffect(() => {
    const trimmed = url.trim();
    if (trimmed.includes("open.spotify.com/")) {
      fetchTrackInfo(trimmed);
    } else {
      if (!isDownloading && !activeJob) {
        setTrackInfo(null);
        setError(null);
      }
    }
  }, [url]);

  const fetchTrackInfo = async (spotifyUrl) => {
    setIsLoadingInfo(true);
    setError(null);
    setDownloadSuccess(false);

    try {
      const res = await fetch(
        `${API_BASE_URL}/api/info?url=${encodeURIComponent(spotifyUrl)}`
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Could not retrieve track information.");
      }
      const data = await res.json();
      setTrackInfo(data);
    } catch (err) {
      setError(err.message || "Failed to resolve track metadata.");
      setTrackInfo(null);
    } finally {
      setIsLoadingInfo(false);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text);
      }
    } catch {
      // Fallback
    }
  };

  const handleDownload = async () => {
    if (!url || !url.includes("open.spotify.com/")) {
      setError("Please provide a valid Spotify link.");
      return;
    }

    if (saveTarget === "drive" && !driveToken) {
      connectGoogleDrive();
      return;
    }

    setIsDownloading(true);
    setError(null);
    setDownloadSuccess(false);
    setDriveResult(null);
    setDownloadStep("Connecting to Hi-Fi streaming providers...");

    try {
      if (saveTarget === "drive") {
        setDownloadStep("Initializing autonomous cloud job on server...");
        const response = await fetch(`${API_BASE_URL}/api/jobs/save-to-drive`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: url.trim(),
            quality: quality,
            embed_lyrics: embedLyrics,
            access_token: driveToken,
          }),
        });

        if (!response.ok) {
          const errJson = await response.json().catch(() => ({}));
          if (response.status === 401) {
            disconnectGoogleDrive();
            throw new Error("Google Drive access expired. Please reconnect your Google Drive.");
          }
          throw new Error(
            errJson.detail || `Server error (${response.status}) while starting cloud transfer.`
          );
        }

        const jobData = await response.json();
        setActiveJob(jobData);
        try {
          localStorage.setItem("spotiflac_active_job_id", jobData.job_id);
          localStorage.setItem(
            "spotiflac_pending_job_config",
            JSON.stringify({
              url: url.trim(),
              quality: quality,
              embed_lyrics: embedLyrics,
            })
          );
        } catch {}

        setIsDownloading(false);
        setDownloadStep("");
        return;
      } else {
        // Step feedback animation
        const stepTimer1 = setTimeout(() => {
          setDownloadStep("Matching lossless audio stream on Tidal / Qobuz...");
        }, 3000);
        const stepTimer2 = setTimeout(() => {
          setDownloadStep("Tagging FLAC metadata, synced lyrics & HD artwork...");
        }, 7000);
        const stepTimer3 = setTimeout(() => {
          setDownloadStep("Preparing file stream for download...");
        }, 12000);

        const downloadEndpoint = `${API_BASE_URL}/api/download?url=${encodeURIComponent(
          url.trim()
        )}&quality=${quality}&embed_lyrics=${embedLyrics}`;

        const response = await fetch(downloadEndpoint);

        clearTimeout(stepTimer1);
        clearTimeout(stepTimer2);
        clearTimeout(stepTimer3);

        if (!response.ok) {
          const errJson = await response.json().catch(() => ({}));
          throw new Error(
            errJson.detail || `Server error (${response.status}) while retrieving audio.`
          );
        }

        // Extract filename from header if available
        let filename = `${trackInfo?.title || "track"} - ${trackInfo?.artists || "artist"}.flac`;
        const disposition = response.headers.get("Content-Disposition");
        if (disposition && disposition.includes("filename=")) {
          const match = disposition.match(/filename="?([^"]+)"?/);
          if (match && match[1]) filename = match[1];
        }

        // Convert stream to Blob and trigger browser download
        setDownloadStep("Saving to your device...");
        const blob = await response.blob();
        const downloadUrl = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = downloadUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(downloadUrl);

        // Celebration
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
          colors: ["#1DB954", "#1ed760", "#ffffff", "#38bdf8"],
        });

        setDownloadSuccess(true);
      }

      // Save to recent history
      if (trackInfo) {
        const item = {
          id: trackInfo.id || Date.now(),
          title: trackInfo.title,
          artist: trackInfo.artists,
          cover: trackInfo.cover_url,
          quality: quality,
          date: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          url: url.trim(),
        };
        const updated = [item, ...history.filter((h) => h.id !== item.id)].slice(0, 8);
        setHistory(updated);
        try {
          localStorage.setItem("spotiflac_history", JSON.stringify(updated));
        } catch {
          // ignore
        }
      }
    } catch (err) {
      setError(
        err.message ||
          "Failed to download. The track might not be available in lossless quality on provider backends."
      );
    } finally {
      setIsDownloading(false);
      setDownloadStep("");
    }
  };

  const clearHistory = () => {
    setHistory([]);
    try {
      localStorage.removeItem("spotiflac_history");
    } catch {
      // ignore
    }
  };

  const formatDuration = (ms) => {
    if (!ms) return "0:00";
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? "0" : ""}${sec}`;
  };

  return (
    <div className="min-h-screen bg-[#07080b] text-white selection:bg-[#1DB954] selection:text-black flex flex-col relative overflow-x-hidden">
      {/* Background glowing ambient light */}
      <div className="absolute top-[-100px] left-1/2 -translate-x-1/2 w-[700px] h-[350px] bg-[#1DB954]/15 rounded-full blur-[130px] pointer-events-none -z-10" />
      <div className="absolute top-[350px] right-[-100px] w-[500px] h-[300px] bg-cyan-500/10 rounded-full blur-[140px] pointer-events-none -z-10" />

      {/* Top Navigation */}
      <header className="border-b border-white/5 bg-[#07080b]/70 backdrop-blur-md sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#1DB954] to-[#1ed760] flex items-center justify-center shadow-lg shadow-[#1DB954]/25">
              <FileAudio className="w-5 h-5 text-black stroke-[2.5]" />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-lg tracking-tight bg-gradient-to-r from-white via-white to-gray-400 bg-clip-text text-transparent">
                SpotiFLAC
              </span>
              <span className="text-[10px] uppercase font-mono tracking-widest px-2 py-0.5 rounded-full bg-[#1DB954]/15 text-[#1DB954] border border-[#1DB954]/30">
                Studio
              </span>
            </div>
          </div>

          {/* Backend Status Pill */}
          <div className="flex items-center gap-3">
            <button
              onClick={checkHealth}
              title="Click to check backend status"
              className="flex items-center gap-2 text-xs px-3 py-1.5 rounded-full bg-white/[0.04] border border-white/10 hover:border-white/20 transition"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  backendOnline === true
                    ? "bg-[#1DB954] shadow-[0_0_8px_#1DB954]"
                    : backendOnline === false
                    ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]"
                    : "bg-gray-400 animate-pulse"
                }`}
              />
              <span className="text-gray-300 font-medium">
                {backendOnline === true
                  ? "Render API: Online"
                  : backendOnline === false
                  ? "API: Warming Up..."
                  : "Checking API..."}
              </span>
            </button>

            <a
              href="https://github.com/asmitsharma-alt/spotiflac-backend"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:flex items-center gap-1.5 text-xs text-gray-400 hover:text-white transition px-3 py-1.5 rounded-full hover:bg-white/5"
            >
              <span>GitHub API</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col items-center">
        {/* Hero Badge & Title */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.03] border border-white/10 text-xs text-gray-300 mb-5 shadow-inner">
            <Sparkles className="w-3.5 h-3.5 text-[#1DB954]" />
            <span>Studio Master 24-bit / 96kHz Lossless Audio</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white mb-4 leading-tight">
            Download Spotify in{" "}
            <span className="bg-gradient-to-r from-[#1DB954] via-[#1ed760] to-emerald-300 bg-clip-text text-transparent">
              Bit-Perfect FLAC
            </span>
          </h1>
          <p className="text-gray-400 text-sm sm:text-base leading-relaxed">
            Extracts native lossless audio matched directly against Tidal, Qobuz, & Deezer.
            Embedded with synced lyrics, ID3 tags, and high-resolution album artwork.
          </p>
        </div>

        {/* Search & Download Panel */}
        <div className="w-full glass-panel-glow rounded-3xl p-5 sm:p-7 mb-10 shadow-2xl transition-all">
          {/* URL Input Box */}
          <div className="relative flex items-center mb-5">
            <div className="absolute left-4 text-gray-400">
              <Music className="w-5 h-5 text-[#1DB954]" />
            </div>

            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Paste Spotify track URL (e.g. https://open.spotify.com/track/...)"
              className="w-full bg-black/60 border border-white/10 rounded-2xl pl-12 pr-28 py-4 text-sm sm:text-base placeholder:text-gray-500 text-white focus:outline-none focus:border-[#1DB954] focus:ring-2 focus:ring-[#1DB954]/20 transition"
            />

            <div className="absolute right-3 flex items-center gap-1.5">
              {url ? (
                <button
                  onClick={() => {
                    setUrl("");
                    setTrackInfo(null);
                    setError(null);
                    setDownloadSuccess(false);
                  }}
                  className="text-xs text-gray-400 hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-white/10 transition"
                >
                  Clear
                </button>
              ) : (
                <button
                  onClick={handlePaste}
                  className="text-xs bg-white/10 hover:bg-white/15 text-gray-300 font-medium px-3 py-1.5 rounded-xl flex items-center gap-1.5 transition"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Paste</span>
                </button>
              )}
            </div>
          </div>

          {/* Controls: Quality Pills & Lyrics Toggle */}
          {/* Controls: Quality, Destination & Lyrics Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider mr-1">
                  Quality:
                </span>
                {[
                  { id: "LOSSLESS", label: "FLAC Lossless", badge: "24-bit / 16-bit" },
                  { id: "HIGH", label: "320k MP3", badge: "High" },
                  { id: "MEDIUM", label: "192k MP3", badge: "Standard" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setQuality(opt.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium transition flex items-center gap-1.5 ${
                      quality === opt.id
                        ? "bg-[#1DB954] text-black font-semibold shadow-md shadow-[#1DB954]/20"
                        : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>

              {/* Destination Selector: Local Device vs Google Drive */}
              <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10">
                <button
                  type="button"
                  onClick={() => setSaveTarget("device")}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    saveTarget === "device"
                      ? "bg-[#1DB954] text-black font-semibold shadow-sm shadow-[#1DB954]/20"
                      : "text-gray-400 hover:text-white"
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Device</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!driveToken) {
                      connectGoogleDrive();
                    } else {
                      setSaveTarget("drive");
                    }
                  }}
                  disabled={isConnectingDrive}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                    saveTarget === "drive"
                      ? "bg-[#4285F4] text-white font-semibold shadow-sm shadow-[#4285F4]/30"
                      : "text-gray-400 hover:text-white hover:bg-white/5"
                  }`}
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>
                    {isConnectingDrive
                      ? "Connecting..."
                      : driveToken
                      ? "Google Drive ✓"
                      : "Connect Drive"}
                  </span>
                </button>
              </div>

              {driveToken && (
                <div className="flex items-center gap-2 text-[11px] text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2.5 py-1 rounded-lg">
                  <Folder className="w-3 h-3 text-[#4285F4]" />
                  <span>Folder: SpotiFLAC</span>
                  <button
                    type="button"
                    onClick={disconnectGoogleDrive}
                    title="Disconnect Google Drive"
                    className="text-gray-400 hover:text-red-300 transition ml-1"
                  >
                    <LogOut className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {/* Embed Lyrics Switch */}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={embedLyrics}
                onChange={(e) => setEmbedLyrics(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-8 h-4 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-[#1DB954] relative" />
              <span className="text-xs text-gray-300">Embed Synced Lyrics</span>
            </label>
          </div>
        </div>

        {/* Loading Metadata Indicator */}
        {isLoadingInfo && (
          <div className="w-full glass-panel rounded-2xl p-6 mb-8 flex items-center justify-center gap-3 animate-pulse">
            <RefreshCw className="w-5 h-5 text-[#1DB954] animate-spin" />
            <span className="text-sm text-gray-300">
              Querying Spotify metadata & resolving track details...
            </span>
          </div>
        )}

        {/* Error Notification */}
        {error && (
          <div className="w-full bg-red-500/10 border border-red-500/20 rounded-2xl p-4 mb-8 flex items-start gap-3 text-red-300 text-sm">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-red-400" />
            <div className="flex-1">
              <p className="font-semibold text-red-200 mb-1">Download Error</p>
              <p className="text-xs leading-relaxed text-red-300/90">{error}</p>
            </div>
          </div>
        )}

        {/* Active Cloud Background Job Progress Card */}
        {activeJob && (
          <div className="w-full glass-panel rounded-3xl p-6 sm:p-8 mb-8 border border-[#4285F4]/30 shadow-2xl bg-[#0b1329]/80 backdrop-blur-xl relative overflow-hidden">
            <div className="absolute top-0 right-0 w-80 h-80 bg-blue-500/10 rounded-full blur-3xl pointer-events-none -z-10" />

            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <span className="relative flex h-3 w-3">
                  {activeJob.status === "in_progress" || activeJob.status === "queued" ? (
                    <>
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span>
                    </>
                  ) : activeJob.status === "completed" ? (
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-[#34A853]"></span>
                  ) : (
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                  )}
                </span>
                <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                  <span>{activeJob.name || "Cloud Transfer Job"}</span>
                  <span className="text-xs px-2.5 py-0.5 rounded-full font-normal bg-white/10 text-gray-300">
                    {activeJob.total_tracks} track{activeJob.total_tracks === 1 ? "" : "s"}
                  </span>
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`text-xs px-3 py-1 rounded-full font-semibold ${
                    activeJob.status === "completed"
                      ? "bg-[#34A853]/20 text-[#34A853] border border-[#34A853]/30"
                      : activeJob.status === "failed"
                      ? "bg-red-500/20 text-red-300 border border-red-500/30"
                      : "bg-[#4285F4]/20 text-blue-300 border border-[#4285F4]/30 animate-pulse"
                  }`}
                >
                  {activeJob.status === "completed"
                    ? "Transfer Complete ✓"
                    : activeJob.status === "failed"
                    ? "Transfer Notice"
                    : "Running in Cloud"}
                </span>

                <button
                  onClick={clearActiveJob}
                  className="text-xs text-gray-400 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 transition"
                >
                  Dismiss
                </button>
              </div>
            </div>

            {/* Tab-Close Immunity Banner */}
            {activeJob.status !== "completed" && activeJob.status !== "failed" && (
              <div className="mb-5 p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/25 flex items-start gap-3">
                <Cloud className="w-5 h-5 text-[#4285F4] flex-shrink-0 mt-0.5" />
                <div className="text-xs text-blue-200/90 leading-relaxed">
                  <strong className="text-white">Tab-Independent Cloud Transfer:</strong> You can safely{" "}
                  <span className="underline font-semibold text-white">close this browser tab</span>, lock your screen,
                  or turn off your device. The cloud server will continue downloading and uploading all tracks
                  directly into your Google Drive (<span className="text-blue-300 font-mono">SpotiFLAC</span> folder).
                </div>
              </div>
            )}

            {/* Error or Interruption Alert with 1-Click Resume */}
            {activeJob.status === "failed" && (
              <div className="mb-5 p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
                  <div className="text-xs text-red-200/90 leading-relaxed">
                    <strong className="text-white">Interrupted: </strong>
                    {activeJob.error || "The background task encountered an error or was interrupted."}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleResumeJob}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-lg shadow-blue-600/30 transition shrink-0 ml-auto sm:ml-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Resume Transfer</span>
                </button>
              </div>
            )}

            {/* Progress bar */}
            <div className="mb-4">
              <div className="flex justify-between text-xs text-gray-300 mb-1.5 font-medium">
                <span className="truncate max-w-[70%]">
                  {activeJob.status === "completed"
                    ? `All ${activeJob.total_tracks} tracks uploaded!`
                    : activeJob.current_track_title
                    ? `Processing: ${activeJob.current_track_title}`
                    : "Starting cloud task..."}
                </span>
                <span className="font-mono">
                  {activeJob.completed_tracks} / {activeJob.total_tracks} (
                  {activeJob.total_tracks > 0
                    ? Math.round((activeJob.completed_tracks / activeJob.total_tracks) * 100)
                    : 0}
                  %)
                </span>
              </div>
              <div className="w-full h-3 rounded-full bg-white/10 overflow-hidden relative">
                <div
                  className={`h-full transition-all duration-500 rounded-full ${
                    activeJob.status === "completed"
                      ? "bg-gradient-to-r from-[#1DB954] to-emerald-400"
                      : "bg-gradient-to-r from-[#4285F4] via-blue-400 to-[#1DB954]"
                  }`}
                  style={{
                    width: `${
                      activeJob.total_tracks > 0
                        ? Math.max(5, Math.round((activeJob.completed_tracks / activeJob.total_tracks) * 100))
                        : 5
                    }%`,
                  }}
                />
              </div>
            </div>

            {/* Uploaded Files List */}
            {activeJob.items && activeJob.items.length > 0 && (
              <div className="mt-4 pt-3 border-t border-white/10">
                <p className="text-xs font-semibold text-gray-400 mb-2 uppercase tracking-wider">
                  Transferred Tracks ({activeJob.items.length}):
                </p>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {activeJob.items.map((item, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 text-xs bg-black/40 border border-white/5 px-3 py-2 rounded-xl"
                    >
                      <div className="flex items-center gap-2 truncate">
                        {item.status === "completed" ? (
                          <CheckCircle2 className="w-4 h-4 text-[#34A853] flex-shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0" />
                        )}
                        <span className="text-gray-200 truncate font-medium">
                          {item.title} - {item.artists}
                        </span>
                        {item.resumed && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 flex-shrink-0 font-normal">
                            Already in Drive (Resumed)
                          </span>
                        )}
                      </div>
                      {item.web_view_link && (
                        <a
                          href={item.web_view_link}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
                        >
                          <span>Open in Drive</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Track / Collection Preview Card */}
        {trackInfo && (
          <div className="w-full glass-panel rounded-3xl p-6 sm:p-8 mb-10 border border-white/10 shadow-2xl relative overflow-hidden">
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
              {/* Cover Art with Glow */}
              <div className="relative group flex-shrink-0">
                {trackInfo.cover_url ? (
                  <div className="relative">
                    <img
                      src={trackInfo.cover_url}
                      alt={trackInfo.title || trackInfo.name}
                      className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl object-cover shadow-2xl border border-white/10"
                    />
                    <div
                      className="absolute inset-0 rounded-2xl blur-xl opacity-30 -z-10"
                      style={{
                        backgroundImage: `url(${trackInfo.cover_url})`,
                        backgroundSize: "cover",
                      }}
                    />
                  </div>
                ) : (
                  <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl bg-white/5 flex items-center justify-center border border-white/10">
                    <Disc className="w-12 h-12 text-gray-600" />
                  </div>
                )}
              </div>

              {/* Metadata Details */}
              <div className="flex-1 flex flex-col justify-between text-center sm:text-left">
                <div>
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mb-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider bg-[#1DB954]/15 text-[#1DB954] border border-[#1DB954]/30">
                      {quality}
                    </span>
                    {trackInfo.is_collection ? (
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono uppercase tracking-wider bg-blue-500/20 text-blue-300 border border-blue-500/30 flex items-center gap-1">
                        <ListMusic className="w-3 h-3" />
                        <span>{trackInfo.type || "Collection"} · {trackInfo.total_tracks} tracks</span>
                      </span>
                    ) : (
                      <>
                        {trackInfo.isrc && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono text-gray-400 bg-white/5">
                            ISRC: {trackInfo.isrc}
                          </span>
                        )}
                        {trackInfo.plays && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] text-gray-400 bg-white/5">
                            {Number(trackInfo.plays).toLocaleString()} plays
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <h2 className="text-xl sm:text-2xl font-bold text-white mb-1.5 leading-snug">
                    {trackInfo.is_collection ? trackInfo.name : trackInfo.title}
                  </h2>
                  <p className="text-base text-[#1DB954] font-medium mb-3">
                    {trackInfo.is_collection
                      ? `${trackInfo.total_tracks} songs ready for cloud transfer`
                      : trackInfo.artists}
                  </p>

                  <div className="text-xs text-gray-400 flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1 mb-6">
                    {trackInfo.album && (
                      <span>
                        Album: <strong className="text-gray-200">{trackInfo.album}</strong>
                      </span>
                    )}
                    {trackInfo.duration_ms && (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDuration(trackInfo.duration_ms)}
                      </span>
                    )}
                    {trackInfo.release_date && (
                      <span>
                        Year:{" "}
                        <strong className="text-gray-200">
                          {trackInfo.release_date.split("-")[0]}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* Primary Action Button */}
                <div>
                  {saveTarget === "drive" ? (
                    <button
                      onClick={handleDownload}
                      disabled={isDownloading || (activeJob && (activeJob.status === "in_progress" || activeJob.status === "queued"))}
                      className={`w-full sm:w-auto px-8 py-3.5 rounded-2xl font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 transition shadow-xl ${
                        isDownloading || (activeJob && (activeJob.status === "in_progress" || activeJob.status === "queued"))
                          ? "bg-[#4285F4]/40 text-white cursor-not-allowed"
                          : "bg-[#4285F4] hover:bg-[#3367D6] text-white hover:shadow-[#4285F4]/30 hover:scale-[1.02] active:scale-[0.98]"
                      }`}
                    >
                      {isDownloading || (activeJob && (activeJob.status === "in_progress" || activeJob.status === "queued")) ? (
                        <>
                          <RefreshCw className="w-5 h-5 animate-spin" />
                          <span>{downloadStep || "Cloud Job Active..."}</span>
                        </>
                      ) : (
                        <>
                          <Cloud className="w-5 h-5 stroke-[2.5]" />
                          <span>
                            {trackInfo.is_collection
                              ? `Save All ${trackInfo.total_tracks} to Google Drive`
                              : `Save ${quality} to Google Drive`}
                          </span>
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={handleDownload}
                      disabled={isDownloading}
                      className={`w-full sm:w-auto px-8 py-3.5 rounded-2xl font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 transition shadow-xl ${
                        isDownloading
                          ? "bg-[#1DB954]/40 text-black cursor-not-allowed"
                          : "bg-[#1DB954] hover:bg-[#1ed760] text-black hover:shadow-[#1DB954]/30 hover:scale-[1.02] active:scale-[0.98]"
                      }`}
                    >
                      {isDownloading ? (
                        <>
                          <RefreshCw className="w-5 h-5 animate-spin" />
                          <span>{downloadStep || "Processing..."}</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-5 h-5 stroke-[2.5]" />
                          <span>Download {quality} Audio</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* In-Flight Progress Animation Bar */}
            {isDownloading && (
              <div className="mt-6 pt-4 border-t border-white/5">
                <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-[#1DB954] via-emerald-400 to-[#1DB954] w-1/2 rounded-full animate-[pulseGlow_1.5s_ease-in-out_infinite] transition-all" />
                </div>
                <p className="text-[11px] text-gray-400 text-center mt-2.5 font-mono">
                  {downloadStep}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Feature Cards Grid */}
        <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-4 mb-12">
          <div className="glass-panel p-5 rounded-2xl">
            <div className="w-9 h-9 rounded-xl bg-[#1DB954]/10 text-[#1DB954] flex items-center justify-center mb-3">
              <Layers className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-bold text-white mb-1">Lossless Audiophile FLAC</h3>
            <p className="text-xs text-gray-400 leading-relaxed">
              Fetches 24-bit / 96kHz or 16-bit / 44.1kHz FLAC audio without MP3 compression
              artifacts.
            </p>
          </div>

          <div className="glass-panel p-5 rounded-2xl">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center mb-3">
              <Radio className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-bold text-white mb-1">Multi-Provider Match</h3>
            <p className="text-xs text-gray-400 leading-relaxed">
              Matches track ISRC codes against Tidal Master, Qobuz, and Deezer HiFi catalogs.
            </p>
          </div>

          <div className="glass-panel p-5 rounded-2xl">
            <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center mb-3">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-bold text-white mb-1">Automatic Ephemeral Storage</h3>
            <p className="text-xs text-gray-400 leading-relaxed">
              Files are streamed directly and purged from server memory immediately upon completion.
            </p>
          </div>
        </div>

        {/* Recent Session Downloads */}
        {history.length > 0 && (
          <div className="w-full glass-panel rounded-3xl p-6 mb-12">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-white/5">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#1DB954]" />
                <span>Recent Downloads</span>
              </h3>
              <button
                onClick={clearHistory}
                className="text-xs text-gray-500 hover:text-red-400 flex items-center gap-1 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>

            <div className="space-y-2">
              {history.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-white/[0.02] hover:bg-white/[0.05] transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.cover ? (
                      <img
                        src={item.cover}
                        alt={item.title}
                        className="w-10 h-10 rounded-lg object-cover flex-shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-white/5 flex items-center justify-center flex-shrink-0">
                        <Music className="w-4 h-4 text-gray-500" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{item.title}</p>
                      <p className="text-xs text-gray-400 truncate">{item.artist}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/5 text-gray-400">
                      {item.quality}
                    </span>
                    <button
                      onClick={() => setUrl(item.url)}
                      className="text-xs text-[#1DB954] hover:underline px-2 py-1"
                    >
                      Reload
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/5 py-6 text-center text-xs text-gray-500">
        <div className="max-w-4xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>
            SpotiFLAC Studio • Connected to Render API (
            <span className="text-gray-400 font-mono">spotiflac-api-jy71.onrender.com</span>)
          </p>
          <p className="text-gray-600">
            For personal archival and educational purposes only.
          </p>
        </div>
      </footer>
    </div>
  );
}
