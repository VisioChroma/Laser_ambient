import LaserFlow from './LaserFlow';
import { useRef, useState, useEffect, useCallback } from 'react';

const DEFAULT_ACCENT = '#ff8a39';
const DEFAULT_COLOR = { r: 255, g: 138, b: 57 };
const MIN_LUMINANCE = 55;
const HOLD_MS = 1000;
const CHANGE_THRESHOLD = 40;
const REVEAL_SHIFT_PX = 220; // single source of truth: travel distance AND total extra scroll room

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
function colorDistance(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function App() {
  const revealImgRef = useRef(null);
  const heroWrapperRef = useRef(null);
  const groupRef = useRef(null);
  const videoBoxRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const scrollProgressRef = useRef(0);
  const scrollTargetRef = useRef(0);

  const candidateColorRef = useRef({ ...DEFAULT_COLOR });
  const candidateSinceRef = useRef(0);
  const targetColorRef = useRef({ ...DEFAULT_COLOR });
  const displayColorRef = useRef({ ...DEFAULT_COLOR });

  const rafRef = useRef(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const [accentColor, setAccentColor] = useState(DEFAULT_ACCENT);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const showFirstFrame = () => {
      v.muted = true;
      const p = v.play();
      if (p && p.then) p.then(() => v.pause()).catch(() => {});
    };
    v.addEventListener('loadedmetadata', showFirstFrame);
    return () => v.removeEventListener('loadedmetadata', showFirstFrame);
  }, []);

  // ---- Scroll: fixed layer always covers full viewport, no gap possible at any scroll position ----
  useEffect(() => {
    const handleScroll = () => {
      const wrapper = heroWrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const raw = -rect.top / REVEAL_SHIFT_PX;
      scrollTargetRef.current = Math.min(Math.max(raw, 0), 1);
    };

    const animate = () => {
      scrollProgressRef.current += (scrollTargetRef.current - scrollProgressRef.current) * 0.08;
      const p = scrollProgressRef.current;
      const group = groupRef.current;
      if (group) {
        group.style.transform = `translateY(-${p * REVEAL_SHIFT_PX}px)`;
      }
      rafRef.current = requestAnimationFrame(animate);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();
    rafRef.current = requestAnimationFrame(animate);

    return () => {
      window.removeEventListener('scroll', handleScroll);
      cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    canvasRef.current = document.createElement('canvas');
    canvasRef.current.width = 16;
    canvasRef.current.height = 9;
    const ctx = canvasRef.current.getContext('2d', { willReadFrequently: true });
    let colorRaf;

    const sampleAndHold = () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.paused) return;
      try {
        ctx.drawImage(video, 0, 0, 16, 9);
        const data = ctx.getImageData(0, 0, 16, 9).data;
        let r = 0, g = 0, b = 0, count = 0;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i]; g += data[i + 1]; b += data[i + 2]; count++;
        }
        r /= count; g /= count; b /= count;

        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
        if (luminance > 0 && luminance < MIN_LUMINANCE) {
          const boost = MIN_LUMINANCE / luminance;
          r = Math.min(255, r * boost);
          g = Math.min(255, g * boost);
          b = Math.min(255, b * boost);
        }

        const now = performance.now();
        const sampled = { r, g, b };

        if (colorDistance(sampled, candidateColorRef.current) > CHANGE_THRESHOLD) {
          candidateColorRef.current = sampled;
          candidateSinceRef.current = now;
        } else {
          candidateColorRef.current = {
            r: candidateColorRef.current.r * 0.85 + r * 0.15,
            g: candidateColorRef.current.g * 0.85 + g * 0.15,
            b: candidateColorRef.current.b * 0.85 + b * 0.15
          };
        }

        if (
          now - candidateSinceRef.current > HOLD_MS &&
          colorDistance(candidateColorRef.current, targetColorRef.current) > CHANGE_THRESHOLD * 0.5
        ) {
          targetColorRef.current = { ...candidateColorRef.current };
        }
      } catch (e) {
        // ignore transient decode errors
      }
    };

    const easeColor = () => {
      const d = displayColorRef.current;
      const t = targetColorRef.current;
      d.r += (t.r - d.r) * 0.04;
      d.g += (t.g - d.g) * 0.04;
      d.b += (t.b - d.b) * 0.04;

      const box = videoBoxRef.current;
      if (box) {
        const hex = rgbToHex(d.r, d.g, d.b);
        box.style.borderColor = hex;
        box.style.boxShadow = `
          0 0 60px 10px rgba(${d.r | 0}, ${d.g | 0}, ${d.b | 0}, 0.45),
          0 0 140px 40px rgba(${d.r | 0}, ${d.g | 0}, ${d.b | 0}, 0.3),
          0 0 260px 90px rgba(${d.r | 0}, ${d.g | 0}, ${d.b | 0}, 0.18)
        `;
      }
      colorRaf = requestAnimationFrame(easeColor);
    };

    const sampleInterval = setInterval(sampleAndHold, 150);
    colorRaf = requestAnimationFrame(easeColor);

    const laserSyncInterval = setInterval(() => {
      const d = displayColorRef.current;
      setAccentColor(rgbToHex(d.r, d.g, d.b));
    }, 100);

    return () => {
      clearInterval(sampleInterval);
      clearInterval(laserSyncInterval);
      cancelAnimationFrame(colorRaf);
    };
  }, []);

  const resetToDefault = useCallback(() => {
    candidateColorRef.current = { ...DEFAULT_COLOR };
    targetColorRef.current = { ...DEFAULT_COLOR };
    displayColorRef.current = { ...DEFAULT_COLOR };
    candidateSinceRef.current = performance.now();
    setAccentColor(DEFAULT_ACCENT);
    if (videoBoxRef.current) {
      videoBoxRef.current.style.borderColor = DEFAULT_ACCENT;
      videoBoxRef.current.style.boxShadow = 'none';
    }
  }, []);

  const handleVideoEnded = useCallback(() => {
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      v.pause();
    }
    setIsPlaying(false);
    resetToDefault();
  }, [resetToDefault]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { v.play(); setIsPlaying(true); }
    else { v.pause(); setIsPlaying(false); }
  }, []);

  const toggleMute = useCallback((e) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  }, []);

  const handleTimeUpdate = () => {
    if (!isSeeking && videoRef.current) setCurrentTime(videoRef.current.currentTime);
  };
  const handleLoadedMetadata = () => {
    if (videoRef.current) setDuration(videoRef.current.duration);
  };
  const handleSeek = (e) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    const value = parseFloat(e.target.value);
    setCurrentTime(value);
    v.currentTime = value;
  };
  const formatTime = (t) => {
    if (!t || isNaN(t)) return '0:00';
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const progressPercent = duration ? (currentTime / duration) * 100 : 0;

  return (
    <div style={{ width: '100%', backgroundColor: '#000000' }}>
      {/* This wrapper's height is the ONLY scrollable distance on the page */}
      <div
        ref={heroWrapperRef}
        style={{ height: `calc(100vh + ${REVEAL_SHIFT_PX}px)`, position: 'relative' }}
      >
        {/* Fixed layer always covers the full viewport — no leftover strip can ever show, at any scroll offset */}
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100%',
            height: '100vh',
            overflow: 'hidden',
            backgroundColor: '#000000',
            zIndex: 1
          }}
        >
          <div
            ref={groupRef}
            style={{ position: 'absolute', inset: 0, willChange: 'transform' }}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const el = revealImgRef.current;
              if (el) {
                el.style.setProperty('--mx', `${x}px`);
                el.style.setProperty('--my', `${y + rect.height * 0.5}px`);
              }
            }}
            onMouseLeave={() => {
              const el = revealImgRef.current;
              if (el) {
                el.style.setProperty('--mx', '-9999px');
                el.style.setProperty('--my', '-9999px');
              }
            }}
          >
            <LaserFlow
              horizontalBeamOffset={0.1}
              verticalBeamOffset={0.0}
              color={accentColor}
              horizontalSizing={0.5}
              verticalSizing={2}
              wispDensity={1}
              wispSpeed={15}
              wispIntensity={5}
              flowSpeed={0.35}
              flowStrength={0.25}
              fogIntensity={0.45}
              fogScale={0.3}
              fogFallSpeed={0.6}
              decay={1.1}
              falloffStart={1.2}
            />

            <div
              ref={videoBoxRef}
              onClick={togglePlay}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translateX(-50%)',
                width: '86%',
                height: '60%',
                backgroundColor: '#120F17',
                borderRadius: '20px',
                border: `2px solid ${DEFAULT_ACCENT}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                zIndex: 6,
                cursor: 'pointer',
                transition: 'border-color 0.3s ease, box-shadow 0.3s ease'
              }}
            >
              <video
                ref={videoRef}
                src="/var.mp4"
                muted={isMuted}
                playsInline
                preload="auto"
                crossOrigin="anonymous"
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={handleVideoEnded}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />

              <div
                style={{
                  position: 'absolute', bottom: 0, left: 0, width: '100%', height: '3px',
                  background: 'rgba(255,255,255,0.15)', zIndex: 7
                }}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${progressPercent}%`,
                    backgroundColor: accentColor,
                    transition: isSeeking ? 'none' : 'width 0.1s linear'
                  }}
                />
              </div>

              <div
                style={{
                  position: 'absolute', bottom: 0, left: 0, right: 0,
                  padding: '14px 16px 10px', display: 'flex', alignItems: 'center', gap: '14px',
                  background: 'linear-gradient(to top, rgba(0,0,0,0.8), rgba(0,0,0,0))',
                  zIndex: 8,
                  opacity: isHovering ? 1 : 0,
                  pointerEvents: isHovering ? 'auto' : 'none',
                  transition: 'opacity 0.25s ease'
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <button onClick={togglePlay} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '13px', padding: 0 }}>
                  {isPlaying ? 'Pause' : 'Play'}
                </button>
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: '12px', minWidth: '38px' }}>{formatTime(currentTime)}</span>
                <input
                  type="range"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={currentTime}
                  onMouseDown={() => setIsSeeking(true)}
                  onMouseUp={() => setIsSeeking(false)}
                  onChange={handleSeek}
                  style={{ flex: 1, accentColor: accentColor, cursor: 'pointer' }}
                />
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: '12px', minWidth: '38px' }}>{formatTime(duration)}</span>
                <button onClick={toggleMute} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '13px', padding: 0 }}>
                  {isMuted ? 'Unmute' : 'Mute'}
                </button>
              </div>
            </div>

            <img
              ref={revealImgRef}
              src="/var.webp"
              alt="Reveal effect"
              style={{
                position: 'absolute', width: '100%', top: '-20%', zIndex: 5,
                mixBlendMode: 'lighten', opacity: 0.3, pointerEvents: 'none',
                '--mx': '-9999px', '--my': '-9999px',
                WebkitMaskImage: 'radial-gradient(circle at var(--mx) var(--my), rgba(255,255,255,1) 0px, rgba(255,255,255,0.95) 60px, rgba(255,255,255,0.6) 120px, rgba(255,255,255,0.25) 180px, rgba(255,255,255,0) 240px)',
                maskImage: 'radial-gradient(circle at var(--mx) var(--my), rgba(255,255,255,1) 0px, rgba(255,255,255,0.95) 60px, rgba(255,255,255,0.6) 120px, rgba(255,255,255,0.25) 180px, rgba(255,255,255,0) 240px)',
                WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat'
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;