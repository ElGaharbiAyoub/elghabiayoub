import React, { useEffect, useRef, useState } from 'react';
import { GameEngine, GameState } from './GameEngine';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [gameState, setGameState] = useState<GameState>({
    health: 100,
    stamina: 100,
    isDead: false,
    score: 0,
    message: "Click to Start"
  });

  const [isMobile, setIsMobile] = useState(false);
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });

  useEffect(() => {
    setIsMobile(/Mobi|Android/i.test(navigator.userAgent) || window.innerWidth < 768);
    if (!canvasRef.current) return;
    const engine = new GameEngine(canvasRef.current, (state) => {
      setGameState(state);
    });
    engineRef.current = engine;

    return () => {
      engine.destroy();
    };
  }, []);

  // Look Touch Handlers (Right side of screen)
  const lookTouchId = useRef<number | null>(null);
  const lastLookX = useRef(0);
  const lastLookY = useRef(0);

  // Move Joystick Handlers (Left side of screen)
  const moveTouchId = useRef<number | null>(null);
  const joystickCenter = useRef({ x: 100, y: window.innerHeight - 100 });

  useEffect(() => {
     joystickCenter.current = { x: 100, y: window.innerHeight - 100 };
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
      for(let i=0; i<e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          // Check if touch is on action buttons (we let standard synthetic events handle those)
          const target = t.target as HTMLElement;
          if (target.closest('.mobile-btn')) continue;

          if (t.clientX > window.innerWidth / 2) {
              if (lookTouchId.current === null) {
                  lookTouchId.current = t.identifier;
                  lastLookX.current = t.clientX;
                  lastLookY.current = t.clientY;
              }
          } else {
              if (moveTouchId.current === null) {
                  moveTouchId.current = t.identifier;
                  // Dynamic center for joystick on touch down
                  joystickCenter.current = { x: t.clientX, y: t.clientY };
                  setJoystickPos({ x: 0, y: 0 });
              }
          }
      }
      if (gameState.message && engineRef.current && !gameState.isDead) {
          engineRef.current.updateState({ message: '' }); // Dismiss message on mobile touch
      }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
      for(let i=0; i<e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === lookTouchId.current && engineRef.current) {
              const dx = t.clientX - lastLookX.current;
              const dy = t.clientY - lastLookY.current;
              engineRef.current.applyLookDelta(dx, dy);
              lastLookX.current = t.clientX;
              lastLookY.current = t.clientY;
          } else if (t.identifier === moveTouchId.current && engineRef.current) {
              const dx = t.clientX - joystickCenter.current.x;
              const dy = t.clientY - joystickCenter.current.y;
              const dist = Math.min(50, Math.sqrt(dx*dx + dy*dy));
              const angle = Math.atan2(dy, dx);
              
              const nx = Math.cos(angle) * dist;
              const ny = Math.sin(angle) * dist;
              
              setJoystickPos({ x: nx, y: ny });
              
              // Map to -1 to 1 for GameEngine
              engineRef.current.mobileJoysticks.move.x = nx / 50;
              engineRef.current.mobileJoysticks.move.y = ny / 50;
          }
      }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
      for(let i=0; i<e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === lookTouchId.current) {
              lookTouchId.current = null;
          } else if (t.identifier === moveTouchId.current && engineRef.current) {
              moveTouchId.current = null;
              setJoystickPos({ x: 0, y: 0 });
              engineRef.current.mobileJoysticks.move.x = 0;
              engineRef.current.mobileJoysticks.move.y = 0;
          }
      }
  };

  return (
    <div className="w-full h-screen overflow-hidden bg-[#050508] font-sans text-white select-none relative" 
         onTouchStart={isMobile ? handleTouchStart : undefined}
         onTouchMove={isMobile ? handleTouchMove : undefined}
         onTouchEnd={isMobile ? handleTouchEnd : undefined}
         onTouchCancel={isMobile ? handleTouchEnd : undefined}
         >
      <canvas ref={canvasRef} className="absolute inset-0 z-0 outline-none" style={{touchAction: 'none'}} />
      
      {/* Immersive UI Overlay */}
      <div className="absolute inset-0 p-6 md:p-10 flex flex-col justify-between pointer-events-none z-10">
        
        {/* Top Section */}
        <div className="flex justify-between items-start">
          <div className="space-y-4 max-w-[50vw]">
            {/* Health Bar (VITAL_STABILITY) */}
            <div className="relative w-48 md:w-80 h-5 md:h-7 bg-black/60 rounded-sm border border-white/5 overflow-hidden flex items-center p-0.5">
              <div 
                className="h-full bg-gradient-to-r from-red-700 via-red-500 to-red-400 transition-all duration-300"
                style={{ width: `${gameState.health}%` }}
              />
              <div className="absolute inset-0 flex items-center px-2 md:px-3 justify-between">
                <span className="text-[8px] md:text-[10px] font-black tracking-tighter italic">VITAL_STABILITY</span>
                <span className={`text-[8px] md:text-[10px] font-mono ${gameState.health <= 20 ? 'text-red-300 animate-pulse' : ''}`}>
                  {Math.round(gameState.health)}%
                </span>
              </div>
            </div>
            {/* Stamina Bar (KINETIC_ENERGY) */}
            <div className="relative w-40 md:w-64 h-4 md:h-5 bg-black/60 rounded-sm border border-white/5 overflow-hidden flex items-center p-0.5">
              <div 
                className="h-full bg-gradient-to-r from-cyan-700 to-cyan-400 shadow-[0_0_15px_rgba(34,211,238,0.3)] transition-all duration-100"
                style={{ width: `${gameState.stamina}%` }}
              />
              <div className="absolute inset-0 flex items-center px-2 md:px-3 justify-between">
                <span className="text-[7px] md:text-[9px] font-black tracking-tighter italic">KINETIC_ENERGY</span>
                <span className="text-[7px] md:text-[9px] font-mono">{Math.round(gameState.stamina)}%</span>
              </div>
            </div>
          </div>
          
          <div className="text-right flex flex-col items-end">
            <div className="text-[10px] md:text-xs text-white/30 font-mono mb-1">SCORE: {gameState.score.toString().padStart(6, '0')}</div>
            <div className="px-3 py-1 md:px-4 md:py-2 bg-white/5 border border-white/10 backdrop-blur-md rounded-sm italic font-black text-sm md:text-xl tracking-widest drop-shadow-md">
              ARENA_09
            </div>
          </div>
        </div>

        {/* Bottom Section (Desktop hints hidden on mobile) */}
        {!isMobile && (
          <div className="flex justify-between items-end">
            <div className="flex gap-4">
              <div className="w-40 p-4 bg-black/40 border border-white/10 backdrop-blur-lg rounded-sm shadow-lg">
                <div className="text-[9px] text-white/40 uppercase mb-2 tracking-widest">Locomotion</div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono"><span>WALK</span><span className="text-white/40">WASD</span></div>
                  <div className="flex justify-between text-[11px] font-mono"><span>SPRINT</span><span className="text-white/40">SHIFT</span></div>
                  <div className="flex justify-between text-[11px] font-mono"><span>SLIDE</span><span className="text-cyan-400">SHIFT+C</span></div>
                  <div className="flex justify-between text-[11px] font-mono"><span>JUMP</span><span className="text-white/40">SPACE</span></div>
                </div>
              </div>
              <div className="w-40 p-4 bg-black/40 border border-white/10 backdrop-blur-lg rounded-sm shadow-lg">
                <div className="text-[9px] text-white/40 uppercase mb-2 tracking-widest">Combat</div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono text-yellow-500"><span>PUNCH</span><span>LMB</span></div>
                  <div className="flex justify-between text-[11px] font-mono"><span>KICK</span><span>F</span></div>
                  <div className="flex justify-between text-[11px] font-mono"><span>THROW</span><span>LMB (HOLDING)</span></div>
                </div>
              </div>
            </div>
            
            <div className="flex items-center gap-6 bg-black/80 p-8 border-t border-l border-white/10 rounded-tl-[40px] backdrop-blur-2xl shadow-2xl">
              <div className="text-center">
                <div className="text-[10px] text-white/30 uppercase mb-1">Status</div>
                <div className="text-xs font-bold px-3 py-1 border border-cyan-500/50 text-cyan-400 bg-cyan-500/10 rounded-sm">
                  SYSTEM_ONLINE
                </div>
              </div>
              <div className="w-px h-10 bg-white/10"></div>
              <div className="text-center">
                <div className="text-[10px] text-white/30 uppercase mb-1">Interaction</div>
                <div className="text-xs font-bold text-white tracking-widest">
                  [E] GRAB
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {isMobile && !gameState.isDead && (
        <div className="absolute inset-0 pointer-events-none z-20">
            {/* Virtual Joystick */}
            {moveTouchId.current !== null && (
               <div className="absolute rounded-full border border-white/20 bg-black/20 backdrop-blur-md w-24 h-24 -ml-12 -mt-12 flex items-center justify-center" 
                    style={{ left: joystickCenter.current.x, top: joystickCenter.current.y }}>
                   <div className="w-10 h-10 bg-white/40 rounded-full shadow-lg" 
                        style={{ transform: `translate(${joystickPos.x}px, ${joystickPos.y}px)` }} />
               </div>
            )}

            {/* Attack / Action Buttons (Right side) */}
            <div className="absolute bottom-8 right-8 flex flex-col gap-4 pointer-events-auto">
               <div className="flex gap-4 justify-end">
                   <button className="mobile-btn w-14 h-14 bg-black/50 border border-white/20 rounded-full active:bg-white/20 active:scale-95 transition-all text-xs font-bold"
                           onTouchStart={() => engineRef.current?.triggerAction('grab')}>
                       GRAB
                   </button>
                   <button className="mobile-btn w-14 h-14 bg-black/50 border border-white/20 rounded-full active:bg-white/20 active:scale-95 transition-all text-xs font-bold"
                           onTouchStart={() => engineRef.current?.triggerAction('jump')}>
                       JMP
                   </button>
               </div>
               <div className="flex gap-4 justify-end -translate-x-8">
                   <button className="mobile-btn w-16 h-16 bg-red-900/50 border border-red-500/50 rounded-full active:bg-red-500/50 active:scale-95 transition-all text-sm font-bold text-red-200"
                           onTouchStart={() => engineRef.current?.triggerAction('kick')}>
                       KICK
                   </button>
                   <button className="mobile-btn w-[72px] h-[72px] bg-yellow-900/50 border border-yellow-500/50 rounded-full active:bg-yellow-500/50 active:scale-95 transition-all text-sm font-bold text-yellow-200"
                           onTouchStart={() => engineRef.current?.triggerAction('punch')}>
                       PUNCH
                   </button>
               </div>
            </div>
            
            {/* Sprint & Crouch (Left side top of joystick area) */}
            <div className="absolute bottom-32 left-8 flex flex-col gap-4 pointer-events-auto">
                <button className={`mobile-btn w-14 h-14 bg-black/50 border border-black/5 rounded-full active:scale-95 transition-all text-[10px] font-bold`}
                           onTouchStart={() => engineRef.current?.triggerAction('sprint_on')}
                           onTouchEnd={() => engineRef.current?.triggerAction('sprint_off')}>
                       SPRINT
                </button>
                <button className="mobile-btn w-14 h-14 bg-black/50 border border-white/20 rounded-full active:bg-white/20 active:scale-95 transition-all text-[10px] font-bold"
                           onTouchStart={() => engineRef.current?.triggerAction('crouch')}>
                       SLIDE
                </button>
            </div>
        </div>
      )}

      {/* Vignette Overlay */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_50%,transparent_20%,rgba(0,0,0,0.5)_100%)] z-10"></div>

      {/* Immersive Crosshair */}
      {!gameState.isDead && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-none z-20">
          <div className="w-8 h-8 md:w-12 md:h-12 border border-cyan-400/20 rounded-full flex items-center justify-center">
            <div className="w-1 h-1 bg-cyan-400 rounded-full shadow-[0_0_8px_#22d3ee]"></div>
          </div>
          <div className="absolute -top-6 text-[8px] text-cyan-400 font-mono tracking-[0.3em] opacity-80">LOCKED</div>
        </div>
      )}

      {/* Message Overlay */}
      {gameState.message && (!isMobile || gameState.isDead) && (
        <div className="absolute inset-0 z-30 pointer-events-none bg-black/90 flex flex-col items-center justify-center backdrop-blur-xl">
          <h1 className="text-4xl md:text-6xl text-center font-black text-transparent bg-clip-text bg-gradient-to-b from-white to-gray-500 tracking-[0.2em] mb-4 drop-shadow-[0_0_30px_rgba(255,255,255,0.1)] uppercase italic">
             {gameState.message}
          </h1>
          {gameState.isDead ? (
             <p className="mt-4 text-[8px] md:text-[10px] text-red-500 font-mono tracking-widest animate-pulse border-y border-red-500/30 bg-red-500/10 px-6 md:px-12 py-2">/// CRITICAL VITAL FAILURE - INITIATE SYSTEM REBOOT (Refresh) ///</p>
          ) : (
             <p className="mt-4 text-[8px] md:text-[10px] text-cyan-400 font-mono tracking-widest animate-pulse border-y border-cyan-400/20 bg-cyan-400/5 px-6 md:px-12 py-2">/// CLICK ANYWHERE TO INITIALIZE NEURAL LINK ///</p>
          )}
        </div>
      )}

    </div>
  );
}
