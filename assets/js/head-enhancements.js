// Run enhancements once, when the DOM is ready. (It used to run four times, on DOMContentLoaded and 100, 500 and 1000 ms
// after load, which stacked observers and click handlers; the parts that look for late content keep their own timers.)
let enhancementsRan = false;
function runEnhancements() {
  if (enhancementsRan) return;
  enhancementsRan = true;
  const prefersReducedMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
  
  // ===== THEME TOGGLE BUTTON CUSTOMIZATION =====
  // Rename the day/night toggle to "render_pdf()" / "view_source"
  function initThemeToggle() {
    // Find the theme toggler button (Wowchemy uses different selectors)
    const themeButton = document.querySelector('.js-theme-toggle') ||
                        document.querySelector('[data-toggle="theme"]') ||
                        document.querySelector('.nav-link[onclick*="theme"]') ||
                        document.querySelector('button[onclick*="theme"]') ||
                        document.querySelector('.theme-toggle');
    
    if (!themeButton || themeButton.dataset.customized) return;
    themeButton.dataset.customized = 'true';
    
    // Hide the default icon
    const icon = themeButton.querySelector('i') || 
                 themeButton.querySelector('svg') ||
                 themeButton.querySelector('.fa, .fas, .far, .fab');
    if (icon) {
      icon.style.display = 'none';
    }
    
    // Create our custom text label
    const label = document.createElement('span');
    label.className = 'theme-toggle-label';
    themeButton.appendChild(label);
    
    // Function to update label based on current theme
    function updateLabel() {
      const isDark = document.body.classList.contains('dark');
      if (isDark) {
        // In Terminal mode, offer to "Render PDF" (switch to manuscript/light)
        label.innerText = 'render_pdf()';
        label.title = 'Switch to Manuscript view';
      } else {
        // In Manuscript mode, offer to "View Source" (switch to terminal/dark)
        label.innerText = 'view_source';
        label.title = 'Switch to Terminal view';
      }
    }
    
    // Initial update
    updateLabel();
    
    // Listen for clicks to update the label
    themeButton.addEventListener('click', function() {
      // Small timeout to allow the body class to change
      setTimeout(updateLabel, 50);
      setTimeout(updateLabel, 200);
    });
    
    // Also observe body class changes
    const bodyObserver = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === 'class') {
          updateLabel();
        }
      });
    });
    bodyObserver.observe(document.body, { attributes: true });
  }
  
  // Initialize theme toggle customization
  initThemeToggle();
  setTimeout(initThemeToggle, 500);
  setTimeout(initThemeToggle, 1000);
  
  // ===== ADVERSARIAL NOISE OVERLAY FOR AVATAR =====
  // Inject overlay elements for the adversarial perturbation effect
  function initAdversarialEffect() {
    const avatarContainers = document.querySelectorAll(
      'section#about .avatar, .hb-about-avatar, .wg-about-avatar, section#about [class*="avatar"]'
    );
    
    avatarContainers.forEach(container => {
      // Skip if already initialized
      if (container.querySelector('.adversarial-noise-overlay')) return;
      
      // Ensure container has relative positioning
      container.style.position = 'relative';
      container.style.overflow = 'hidden';
      
      // Create noise overlay
      const noiseOverlay = document.createElement('div');
      noiseOverlay.className = 'adversarial-noise-overlay';
      container.appendChild(noiseOverlay);
      
      // Create color shift overlay
      const colorOverlay = document.createElement('div');
      colorOverlay.className = 'adversarial-color-overlay';
      container.appendChild(colorOverlay);
    });
  }
  
  // Initialize adversarial effect
  initAdversarialEffect();
  setTimeout(initAdversarialEffect, 500);
  setTimeout(initAdversarialEffect, 1500);
  
  // ===== SCROLL PROGRESS BAR =====
  if (!document.querySelector('.scroll-progress')) {
    const scrollProgress = document.createElement('div');
    scrollProgress.className = 'scroll-progress';
    document.body.prepend(scrollProgress);
    
    function updateScrollProgress() {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const scrollPercent = (scrollTop / docHeight) * 100;
      scrollProgress.style.width = scrollPercent + '%';
    }
    
    window.addEventListener('scroll', updateScrollProgress);
    updateScrollProgress();
  }

  // ===== DYNAMIC SECTION NAV HIGHLIGHT (SCROLL SPY) =====
  function initScrollSpy() {
    if (document.body.dataset.scrollSpyInit === 'true') return;
    document.body.dataset.scrollSpyInit = 'true';

    const navLinks = Array.from(document.querySelectorAll('.navbar-nav a[href^="#"], .navbar-nav a[href^="/#"]'));
    if (!navLinks.length) return;

    const linkMap = new Map();
    const sections = [];

    navLinks.forEach(link => {
      let href = link.getAttribute('href');
      if (!href) return;
      if (href.startsWith('/')) href = href.slice(1);
      if (!href.startsWith('#')) return;
      const id = href.slice(1);
      if (!id) return;
      const section = document.getElementById(id);
      if (!section) return;
      linkMap.set(id, link);
      sections.push(section);
    });

    if (!sections.length) return;

    function setActive(id) {
      navLinks.forEach(l => l.classList.remove('active'));
      const link = linkMap.get(id);
      if (link) link.classList.add('active');
    }

    if ('IntersectionObserver' in window) {
      const visibility = new Map();
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          visibility.set(entry.target.id, entry.intersectionRatio);
        });
        let bestId = null;
        let bestRatio = 0;
        visibility.forEach((ratio, id) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestId = id;
          }
        });
        if (bestId) setActive(bestId);
      }, { rootMargin: '-25% 0px -55% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] });

      sections.forEach(section => observer.observe(section));
      setTimeout(() => {
        const firstVisible = sections.find(sec => sec.getBoundingClientRect().top >= 0);
        setActive((firstVisible && firstVisible.id) || sections[0].id);
      }, 50);
    } else {
      function onScroll() {
        let currentId = sections[0].id;
        sections.forEach(sec => {
          const rect = sec.getBoundingClientRect();
          if (rect.top <= 120 && rect.bottom > 120) {
            currentId = sec.id;
          }
        });
        setActive(currentId);
      }
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }
  }

  initScrollSpy();
  setTimeout(initScrollSpy, 500);
  
  // ===== RESEARCH VISUALIZATIONS INJECTION (into Research Impact section) =====
  // Find by searching all headings for "Research Impact"
  if (!document.querySelector('.viz-wrapper')) {
    let targetElement = null;
    
    // Find heading containing "Research Impact"
    const allHeadings = document.querySelectorAll('h1, h2, h3');
    allHeadings.forEach(heading => {
      if (heading.textContent.includes('Research Impact') && !targetElement) {
        // Found the heading, get its parent section or container
        targetElement = heading.closest('section') || 
                        heading.closest('.home-section') ||
                        heading.closest('[class*="block"]') ||
                        heading.parentElement;
      }
    });
    
    if (targetElement) {
      // WebP versions of the map (layouts/partials/impact/impact_stats.html); the PNG stays as the fallback src.
      const mapSets = document.getElementById('research-map-srcsets');
      const mapSrcset = mapSets ? mapSets.getAttribute(document.body.classList.contains('dark') ? 'data-dark' : 'data-light') : '';
      const mapSrcsetAttr = mapSrcset ? ` srcset="${mapSrcset}" sizes="(max-width: 1400px) 100vw, 1324px"` : '';
      const vizHTML = `
        <div class="viz-grid" style="margin-top: 30px; grid-template-columns: 1fr;">
          <div class="viz-column">
            <details class="viz-details" id="home-footprint-details">
              <summary>Research Footprint</summary>
              <div class="viz-content">
                <div id="home-footprint-map" style="display:none; height:440px; border-radius:8px; overflow:hidden;"></div>
                <img src="/images/research-map.png"${mapSrcsetAttr} alt="World map marking the cities of conferences where Benjamin Ampel presented and the institutions of his collaborators" class="viz-image" id="map-img" width="2291" height="1438" loading="lazy" decoding="async">
                <p class="viz-caption">Conference presentations and collaborator institutions worldwide &mdash; derived automatically from the publication record</p>
              </div>
            </details>
          </div>
        </div>
      `;
      
      const vizWrapper = document.createElement('div');
      vizWrapper.className = 'viz-wrapper';
      vizWrapper.innerHTML = vizHTML;
      
      // Append to the section
      targetElement.appendChild(vizWrapper);

      // Upgrade the static footprint PNG to an interactive Leaflet map on
      // first open. Data comes from dashboard_payload.json, which is
      // auto-derived from publications.json at build time, so the map stays
      // current as new papers are added. The PNG remains the no-JS fallback.
      const fpDetails = vizWrapper.querySelector('#home-footprint-details');
      if (fpDetails) fpDetails.addEventListener('toggle', function () {
        if (!fpDetails.open || fpDetails.dataset.mapReady) return;
        fpDetails.dataset.mapReady = '1';
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css';
        document.head.appendChild(css);
        const s = document.createElement('script');
        s.src = '/vendor/leaflet/leaflet.js';
        s.onload = function () {
          // A small build-time extract of the footprint (data-footprint-url, about 10 KB) instead of the 463 KB dashboard payload.
          const fpSrc = document.querySelector('[data-footprint-url]');
          const fpUrl = fpSrc ? fpSrc.getAttribute('data-footprint-url') : '';
          (fpUrl ? fetch(fpUrl).then(r => r.json()).then(footprint => ({ footprint })) : fetch('/data/dashboard_payload.json').then(r => r.json())).then(payload => {
            const el = document.getElementById('home-footprint-map');
            if (!el || !window.L) return;
            el.style.display = 'block';
            const map = L.map(el, { scrollWheelZoom: false, worldCopyJump: true }).setView([30, -20], 2);
            const dark = document.body.classList.contains('dark');
            L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_' + (dark ? 'Dark' : 'Light') + '_Gray_Base/MapServer/tile/{z}/{y}/{x}',
              { attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors', maxZoom: 16 }).addTo(map);
            const colors = { Conference: '#4ade80', Collaboration: '#00bfff', Institution: '#ff6b35' };
            ((payload.footprint || {}).points || []).forEach(pt => {
              if (pt.lat == null || pt.lng == null) return;
              const c = colors[pt.cat] || '#888';
              L.circleMarker([pt.lat, pt.lng], { radius: 7, color: c, weight: 2, fillColor: c, fillOpacity: 0.55 })
                .addTo(map)
                .bindPopup('<strong>' + pt.title + '</strong><br>' + (pt.location || '') +
                  (pt.desc ? '<br><span style="font-size:0.8em;opacity:0.8">' + pt.desc + '</span>' : ''));
            });
            const img = document.getElementById('map-img');
            if (img) img.style.display = 'none';
            setTimeout(() => map.invalidateSize(), 150);
          }).catch(() => {});
        };
        document.body.appendChild(s);
      });
      
      // Update images for dark mode
      setTimeout(() => {
        if (typeof updateImageThemes === 'function') {
          updateImageThemes();
        }
      }, 100);
    }
  }
  
  // ===== COLLAPSIBLE PUBLICATION SECTIONS =====
  const publicationTitles = [
    { text: 'Journal Publications' },
    { text: 'Conference Publications' },
    { text: 'Workshop Papers' }
  ];
  
  // Find headings and wrap their sections
  const allHeadings = document.querySelectorAll('h1, h2, h3');
  
  publicationTitles.forEach(({ text }) => {
    allHeadings.forEach(heading => {
      if (heading.textContent.trim() === text) {
        // Get the parent section
        const section = heading.closest('section') || 
                        heading.closest('.home-section') ||
                        heading.closest('[class*="block"]') ||
                        heading.parentElement.parentElement;
        
        if (!section || section.querySelector('.pub-details')) return;
        
        // Find publication items - look for links or list items
        const pubItems = section.querySelectorAll('a[href*="publication"], .citation, article, li');
        const count = pubItems.length;
        
        if (count === 0) return;
        
        // Get all content after the heading
        const contentElements = [];
        let sibling = heading.nextElementSibling;
        while (sibling) {
          contentElements.push(sibling.cloneNode(true));
          sibling = sibling.nextElementSibling;
        }
        
        // Also check parent's siblings if heading is in a wrapper
        if (contentElements.length === 0) {
          const headingParent = heading.parentElement;
          sibling = headingParent.nextElementSibling;
          while (sibling) {
            contentElements.push(sibling.cloneNode(true));
            sibling = sibling.nextElementSibling;
          }
        }
        
        if (contentElements.length === 0) return;
        
        // Create details/summary wrapper
        const details = document.createElement('details');
        details.className = 'pub-details';
        
        const summary = document.createElement('summary');
        summary.className = 'pub-summary';
        summary.innerHTML = `${text} <span class="pub-count">(${count})</span>`;
        
        details.appendChild(summary);
        
        const contentWrapper = document.createElement('div');
        contentWrapper.className = 'pub-content';
        contentElements.forEach(el => contentWrapper.appendChild(el));
        details.appendChild(contentWrapper);
        
        // Remove original content and add the collapsible
        let sibling2 = heading.nextElementSibling;
        while (sibling2) {
          const next = sibling2.nextElementSibling;
          sibling2.remove();
          sibling2 = next;
        }
        
        // Also try removing from heading parent
        const headingParent = heading.parentElement;
        if (headingParent !== section) {
          sibling2 = headingParent.nextElementSibling;
          while (sibling2) {
            const next = sibling2.nextElementSibling;
            sibling2.remove();
            sibling2 = next;
          }
        }
        
        // Insert the details after heading/heading parent
        if (headingParent !== section) {
          headingParent.after(details);
        } else {
          heading.after(details);
        }
      }
    });
  });
  
  // ===== PUBLICATIONS TIMELINE CHART =====
  function animatePublicationBars() {
    const bars = document.querySelectorAll('.pub-chart-bar');
    bars.forEach((bar, index) => {
      const targetWidth = bar.getAttribute('data-width');
      if (targetWidth && !bar.classList.contains('animated')) {
        bar.classList.add('animated');
        if (prefersReducedMotion) {
          bar.style.width = targetWidth;
        } else {
          setTimeout(() => {
            bar.style.width = targetWidth;
          }, index * 100);
        }
      }
    });
  }
  
  // ===== ANIMATED COUNTERS =====
  function animateCounter(element, target, suffix = '') {
    if (prefersReducedMotion) {
      element.textContent = target;
      return;
    }
    const duration = 2000;
    const start = 0;
    const startTime = performance.now();
    
    // Handle numbers with + or other suffixes
    const numericTarget = parseFloat(target.replace(/[^0-9.]/g, ''));
    const hasPlus = target.includes('+');
    const hasM = target.includes('M');
    const hasK = target.includes('K');
    
    function update(currentTime) {
      const elapsed = currentTime - startTime;
      const progress = Math.min(elapsed / duration, 1);
      
      // Easing function for smooth animation
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const current = Math.floor(easeOut * numericTarget);
      
      let display = current.toString();
      if (hasM) display = current + 'M';
      if (hasK) display = current + 'K';
      if (hasPlus) display += '+';
      
      element.textContent = display;
      
      if (progress < 1) {
        requestAnimationFrame(update);
      } else {
        element.textContent = target; // Ensure final value is exact
      }
    }
    
    requestAnimationFrame(update);
  }
  
  // ===== SKILL BARS ANIMATION =====
  function animateSkillBars() {
    const skillBars = document.querySelectorAll('.skill-progress');
    skillBars.forEach(bar => {
      const width = bar.getAttribute('data-width') || bar.style.width;
      if (width) {
        if (prefersReducedMotion) {
          bar.style.width = width;
        } else {
          bar.style.width = '0';
          setTimeout(() => {
            bar.style.width = width;
          }, 100);
        }
      }
    });
  }
  
  // ===== TIMELINE ANIMATION =====
  function animateTimeline() {
    const items = document.querySelectorAll('.timeline-item');
    items.forEach((item, index) => {
      if (prefersReducedMotion) {
        item.classList.add('visible');
      } else {
        setTimeout(() => {
          item.classList.add('visible');
        }, index * 150);
      }
    });
  }
  
  // ===== INTERSECTION OBSERVER =====
  const observerOptions = {
    threshold: 0.2,
    rootMargin: '0px 0px -50px 0px'
  };
  
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting && !entry.target.dataset.animated) {
        entry.target.dataset.animated = 'true';
        
        // Animate stat counters
        if (entry.target.classList.contains('stat-card')) {
          const numberEl = entry.target.querySelector('.stat-number');
          if (numberEl) {
            const target = numberEl.textContent;
            animateCounter(numberEl, target);
          }
        }
        
        // Animate skill bars in view
        if (entry.target.classList.contains('skill-bar')) {
          const progress = entry.target.querySelector('.skill-progress');
          if (progress) {
            const width = progress.getAttribute('data-width') || progress.style.width;
            progress.style.width = '0';
            setTimeout(() => {
              progress.style.width = width;
            }, 100);
          }
        }
      }
    });
  }, observerOptions);
  
  // Observe all animated elements
  document.querySelectorAll('.stat-card').forEach(el => observer.observe(el));
  document.querySelectorAll('.skill-bar').forEach(el => observer.observe(el));
  
  // Store original widths for skill bars
  document.querySelectorAll('.skill-progress').forEach(bar => {
    const width = bar.style.width;
    if (width) {
      bar.setAttribute('data-width', width);
      bar.style.width = '0';
    }
  });
  
  // ===== PUBLICATIONS CHART OBSERVER =====
  const pubChartObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        animatePublicationBars();
        pubChartObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.3 });
  
  const pubChart = document.querySelector('.pub-chart-container');
  if (pubChart) {
    pubChartObserver.observe(pubChart);
  }
  
  // ===== IMAGE THEME SWITCHING =====
  function updateImageThemes() {
    const isDark = document.body.classList.contains('dark');
    
    // Define images that have dark/light variants
    const themeImages = [
      { selector: 'img[src*="impact-dashboard"]', light: '/images/impact-dashboard.png', dark: '/images/impact-dashboard-dark.png' },
      { selector: 'img[src*="research-map"], #map-img', light: '/images/research-map.png', dark: '/images/research-map-dark.png', srcsets: 'research-map-srcsets' }
    ];
    
    themeImages.forEach(({ selector, light, dark, srcsets }) => {
      const sets = srcsets && document.getElementById(srcsets);
      const newSrcset = sets ? sets.getAttribute(isDark ? 'data-dark' : 'data-light') : '';
      const imgs = document.querySelectorAll(selector);
      imgs.forEach(img => {
        if (img) {
          const newSrc = isDark ? dark : light;
          if (!img.src.endsWith(newSrc)) {
            img.src = newSrc;
          }
          if (newSrcset && img.getAttribute('srcset') !== newSrcset) img.setAttribute('srcset', newSrcset);
        }
      });
    });
  }
  
  // Update on page load
  updateImageThemes();
  
  // Listen for theme changes
  const themeObserver = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.attributeName === 'class') {
        updateImageThemes();
      }
    });
  });
  
  themeObserver.observe(document.body, { attributes: true });
  
  // (The tsParticles background was replaced by a CSS grid on #about::before, assets/css/head-inline.css, 2026-10-24.)

  // Map and dashboard are now static PNG images with theme switching
  
  // ===== CITATION COPY HELPERS =====
  const decodeCopyText = (raw) => {
    if (!raw) return '';
    try { return decodeURIComponent(raw); } catch (e) { return raw; }
  };

  // Screen readers hear the result from one polite region that exists before anything is copied.
  const copyStatus = document.createElement('div');
  copyStatus.className = 'sr-only copy-status';
  copyStatus.setAttribute('role', 'status');
  document.body.appendChild(copyStatus);
  let announceTimer;
  const announce = (message) => {
    // Emptied first, so the same message twice in a row is read twice.
    copyStatus.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { copyStatus.textContent = message; }, 100);
  };

  // True only when the browser says the text was copied. Selecting the textarea takes focus, so it is given back.
  const fallbackCopy = (text) => {
    const focused = document.activeElement;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.className = 'sr-only';
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try { copied = document.execCommand('copy') === true; } catch (e) {}
    document.body.removeChild(textarea);
    if (focused && focused.focus) focused.focus({ preventScroll: true });
    return copied;
  };

  const removeCopyFallback = () => {
    document.querySelectorAll('.copy-fallback').forEach((box) => box.remove());
  };

  // Copying was refused: show the exact text, selected, under the buttons so it can be copied by hand.
  const showCopyFallback = (text, button, label) => {
    removeCopyFallback();
    const box = document.createElement('div');
    box.className = 'copy-fallback';
    const note = document.createElement('div'); // not a <p>: the light theme gives paragraphs a drop cap
    note.textContent = 'Could not copy. The citation is selected below so you can copy it yourself.';
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = text;
    field.rows = Math.min(10, Math.max(4, text.split('\n').length));
    field.setAttribute('aria-label', `${label} citation`);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); // the research map also closes its panel on Escape
      box.remove();
      button.focus();
    });
    box.append(note, field);
    button.parentElement.insertAdjacentElement('afterend', box);
    field.focus();
    field.select();
    announce(note.textContent);
  };

  const copyTextToClipboard = (text, button) => {
    if (!text || !button) return;
    const label = button.dataset.copyLabel || 'BibTeX';
    const succeeded = () => {
      removeCopyFallback();
      const original = button.dataset.copyOriginalHtml || button.innerHTML;
      button.dataset.copyOriginalHtml = original;
      button.classList.add('copied');
      button.innerHTML = 'Copied';
      clearTimeout(button.copyTimer);
      button.copyTimer = setTimeout(() => {
        button.classList.remove('copied');
        button.innerHTML = original;
      }, 1500);
      announce(`${label} citation copied.`);
    };
    const fallBack = () => {
      if (fallbackCopy(text)) succeeded();
      else showCopyFallback(text, button, label);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(succeeded, fallBack);
    } else {
      fallBack();
    }
  };

  window.copyBibtex = function(button) {
    const raw = button ? (button.dataset.bibtex || button.dataset.copyText) : '';
    copyTextToClipboard(decodeCopyText(raw), button);
  };

  // Citations for the research map, which knows a paper's title, authors, year, short venue and type, not its volume,
  // pages or DOI. Names and BibTeX follow layouts/shortcodes/publication_extras.html, which builds the paper pages' entry.
  window.buildCitationFormats = function(meta) {
    const info = meta || {};
    const clean = (value) => (value || '').toString().replace(/\s+/g, ' ').trim();
    const title = clean(info.title) || 'Untitled';
    const year = clean(info.year);
    const venue = clean(info.venue);
    const doi = clean(info.doi);
    const type = clean(info.type);
    const authors = (Array.isArray(info.authors) ? info.authors : clean(info.authors).split(',')).map(clean).filter(Boolean);

    // "Jay F. Nunamaker Jr." -> last "Nunamaker", given ["Jay", "F."], suffix "Jr."
    const names = authors.map((full) => {
      const match = full.match(/,?\s+(jr|sr|ii|iii|iv)\.?$/i);
      const parts = (match ? full.slice(0, match.index) : full).split(' ');
      const suffix = !match ? '' : /^(jr|sr)$/i.test(match[1])
        ? `${match[1][0].toUpperCase()}r.`
        : match[1].toUpperCase();
      return { last: parts.pop(), given: parts, suffix };
    });
    const inverted = (n, given) => [n.last, given, n.suffix].filter(Boolean).join(', ');
    const apaNames = names.map((n) => inverted(n, n.given
      .map((g) => g.split('-').filter(Boolean).map((piece) => `${piece[0]}.`).join('-'))
      .join(' ')));
    const chicagoNames = names.map((n, i) => (i === 0
      ? inverted(n, n.given.join(' '))
      : [...n.given, n.last, n.suffix].filter(Boolean).join(' ')));
    const apaAuthors = apaNames.length > 1
      ? `${apaNames.slice(0, -1).join(', ')}, & ${apaNames[apaNames.length - 1]}`
      : apaNames[0] || 'Unknown';
    const chicagoAuthors = chicagoNames.length > 1
      ? `${chicagoNames.slice(0, -1).join(', ')}, and ${chicagoNames[chicagoNames.length - 1]}`
      : chicagoNames[0] || 'Unknown';

    const bibType = type === 'journal' ? 'article' : (type === 'conference' || type === 'workshop') ? 'inproceedings' : 'misc';
    const stop = (text) => (/[.?!]$/.test(text) ? text : `${text}.`);
    const source = venue ? stop(bibType === 'inproceedings' ? `In ${venue}` : venue) : '';
    const link = doi ? `https://doi.org/${doi}` : '';
    const apa = [`${apaAuthors} (${year || 'n.d.'}).`, stop(title), source, link].filter(Boolean).join(' ');
    const chicago = [stop(chicagoAuthors), `${year || 'n.d.'}.`, `"${stop(title)}"`, source, link && `${link}.`]
      .filter(Boolean).join(' ');

    // The backslash is in the same pass, so the ones this adds are not escaped again.
    const tex = (text) => text.replace(/[\\&%$#_]/g, (c) => (c === '\\' ? '\\textbackslash{}' : `\\${c}`));
    // Words with a capital after the first character (CVE, GitHub, ATT&CK) are braced so styles keep them.
    const braced = title.replace(/[\p{L}\p{N}&]+\p{Lu}[\p{L}\p{N}&]*/gu, '{$&}');
    const keyName = (names.length ? names[0].last : 'ampel').toLowerCase().replace(/[^a-z]/g, '');
    const keyWord = title.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    const fields = [
      ['title', tex(braced)],
      ['author', tex(names.map((n) => [n.last, n.suffix, n.given.join(' ')].filter(Boolean).join(', ')).join(' and '))],
      [bibType === 'article' ? 'journal' : 'booktitle', tex(venue)],
      ['year', year],
      ['doi', doi],
    ].filter(([, value]) => value).map(([name, value]) => `  ${name}={${value}}`);
    const bibtex = `@${bibType}{${keyName}${year}${keyWord},\n${fields.join(',\n')}\n}`;

    return { apa, chicago, bibtex };
  };

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy-text]');
    if (!button) return;
    event.preventDefault();
    const text = decodeCopyText(button.dataset.copyText || '');
    copyTextToClipboard(text, button);
  });
  
  // Altmetric badges come only from the altmetric shortcode (layouts/shortcodes/altmetric.html), which loads embed.js on
  // its own page. A copy injected here on the other publication pages showed an empty "?" donut.
  
}

// The script is deferred, so the DOM is parsed when it runs; DOMContentLoaded has not fired yet.
document.addEventListener('DOMContentLoaded', runEnhancements);

