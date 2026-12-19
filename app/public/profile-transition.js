// Both directions use the same two moves, meeting at the center of the screen.
function profileMotion(dialog, button, direction) {
  if (!button?.animate || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return null;
  const source = button.querySelector('.avatar-tile');
  const stage = document.createElement('div'), shade = document.createElement('div');
  stage.className = 'profile-transition';
  stage.setAttribute('aria-hidden','true');
  const portrait = source.cloneNode(true);
  stage.append(shade,portrait);
  dialog.append(stage);
  const center = portrait.getBoundingClientRect();
  function fit(rect) {
    const x = rect.left + rect.width/2 - (center.left + center.width/2);
    const y = rect.top + rect.height/2 - (center.top + center.height/2);
    return `translate(${x}px,${y}px) scale(${rect.width/center.width})`;
  }
  source.style.visibility = 'hidden';
  let lift;
  return {
    picker() {
      dialog.classList.remove('over-library');
      // Measure after focus and scrolling so the portrait lands on the actual tile.
      const tile = fit(source.getBoundingClientRect());
      const duration = 390, fadeDuration = 185;
      shade.animate([{opacity:0},{opacity:1}],{
        direction,duration:fadeDuration,delay:direction==='reverse'?duration-fadeDuration:0,
        easing:'ease-out',fill:'both'
      });
      return portrait.animate([{transform:tile},{transform:'none'}],{
        direction,duration,easing:'cubic-bezier(.38,0,.16,1)',fill:'both'
      }).finished;
    },
    library(target) {
      dialog.classList.add('over-library');
      const duration = 460, easing = 'cubic-bezier(.48,0,.22,1)';
      const visible = target?.width && target.left >= 0 && target.right <= innerWidth &&
        target.top >= 0 && target.bottom <= innerHeight;
      const end = visible ? {transform:fit(target)} : {transform:'scale(.8)',opacity:0};
      portrait.animate([{transform:'none'},end],{direction,duration,easing,fill:'both'});
      lift = document.querySelector('main .library').animate([{transform:'translateY(1.2em)'},{transform:'none'}],{
        direction,duration,easing:'cubic-bezier(.22,.7,.2,1)'
      });
      return shade.animate([{opacity:1},{opacity:0}],{direction,duration,easing,fill:'both'}).finished;
    },
    remove() {
      dialog.classList.remove('over-library');
      lift?.cancel();
      for (const animation of stage.getAnimations({subtree:true})) animation.cancel();
      source.style.visibility = '';
      stage.remove();
    }
  };
}

export function startProfileTransition(dialog, button, {
  artwork='#featureImage:not([hidden]),#featurePoster:not([hidden]),#chipAvatar img',
  avatar='#chipAvatar .avatar-tile'
}={}) {
  const motion = profileMotion(dialog,button,'normal');
  if (!motion) return null;
  // A failed or canceled profile request can tear down the stage before reveal.
  const arrived = motion.picker().catch(()=>{});
  return {
    async reveal() {
      // Load artwork in parallel with the first move, but don't hold Home
      // behind a slow or unavailable backdrop.
      const images = document.querySelectorAll(artwork);
      const decoded = Promise.allSettled([...images].map(image=>image.decode()));
      const artworkReady = Promise.race([decoded,new Promise(resolve=>setTimeout(resolve,420))]);
      await Promise.allSettled([arrived,artworkReady]);
      await motion.library(document.querySelector(avatar)?.getBoundingClientRect()).catch(()=>{});
    },
    remove:motion.remove
  };
}

export async function returnToProfiles(dialog, button, origin) {
  if (!origin?.width) return;
  const motion = profileMotion(dialog,button,'reverse');
  if (!motion) return;
  // Keep the picker responsive to quick selections, remote navigation and Back.
  const events = new AbortController();
  const stop = () => {
    if (events.signal.aborted) return;
    events.abort();
    motion.remove();
  };
  for (const type of ['click','focusin','close','wheel']) {
    dialog.addEventListener(type,stop,{capture:true,signal:events.signal});
  }
  window.addEventListener('resize',stop,{signal:events.signal});
  try {
    await motion.library(origin);
    if (!events.signal.aborted && dialog.open) await motion.picker();
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    stop();
  }
}
