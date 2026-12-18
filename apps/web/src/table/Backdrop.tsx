import { useEffect, useRef } from 'react';

export function Backdrop({ night }: { night: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef(night);
  current.current = night;

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const particles = Array.from({ length: 62 }, () => ({
      x: Math.random(), y: Math.random(), phase: Math.random() * 7,
      size: 1 + Math.random() * 2.1, speed: .001 + Math.random() * .006,
    }));
    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    function resize() {
      width = element!.width = window.innerWidth;
      height = element!.height = window.innerHeight;
    }
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - last < 31) return;
      last = now;
      const t = now / 1000;
      const dark = current.current;
      context!.clearRect(0, 0, width, height);
      for (const [index, mote] of particles.entries()) {
        const x = ((mote.x + t * mote.speed) % 1) * width;
        const y = ((mote.y + 1 + Math.sin(t * .28 + mote.phase) * .04) % 1) * height;
        const light = (.3 + .28 * Math.sin(t * .9 + mote.phase)) * (dark ? .8 : .5);
        if (dark && index % 12 === 0) {
          const haze = context!.createRadialGradient(x, y, 0, x, y, height * .23);
          haze.addColorStop(0, 'rgba(125,162,194,.055)');
          haze.addColorStop(1, 'rgba(125,162,194,0)');
          context!.fillStyle = haze;
          context!.fillRect(x - height * .23, y - height * .23, height * .46, height * .46);
        }
        context!.beginPath();
        context!.fillStyle = dark ? `rgba(250,190,103,${light})` : `rgba(255,228,180,${light})`;
        context!.shadowColor = '#ffcb7f';
        context!.shadowBlur = dark ? 10 : 0;
        context!.arc(x, y, mote.size * (dark ? 1 : .64), 0, Math.PI * 2);
        context!.fill();
        context!.shadowBlur = 0;
      }
    }
    resize();
    window.addEventListener('resize', resize);
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); };
  }, []);

  return <div className="stage-backdrop" data-night={night} aria-hidden>
    <div className="backdrop-night" /><div className="backdrop-day" /><div className="stage-vignette" /><canvas ref={canvas} />
  </div>;
}
