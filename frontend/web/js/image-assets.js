"use strict";

window.FoodFlowImages = (() => {
  const restaurantPhotos = new Set(["onegin", "vkusno", "masterskayamuki", "hochupuri"]);
  // Small inline previews cover native swipes while the full artwork is still downloading.
  const bannerPreviews = {
    adonegin: "UklGRj4BAABXRUJQVlA4IDIBAABQBwCdASokABIAPtFWoUwoJKMiKq35ABoJZgCdMoR3NIBlgBHge+0sLy0ejCDC0/+kDf8Oy1O7Sn30UMVu1hiBzthAAP70dOof31Ob5pf0SfWhN3V+6Uh7NGr+wZJlO7D+JziXvD3pn5eWz5q+KWJordWl8rSPTfzuoQykqVqdGum2LQ1TSbpB8haAMh9QPuNhN7QqT7tcuHv/Z13fHRfcnU7j/kn2yZCoE1le5L6bpBeK7rw8yYJVEG8wLLtAt/WE8cUwAKAL0IANPngLDIkIcsNXl4jyUCBu8Vy0YNgU88mroKElt5GYIBXZlsaINO6KSkIJ9jI6HMP1D+Y/+D72fuiVFWXh4C7UI51ChSd+S8/eQKdaR8uaSQQSt93sbmLl4ifIbE+fGqIaAI+jSq3xwAA=",
    admasterskaya: "UklGRk4BAABXRUJQVlA4IEIBAADQBwCdASokABIAPtFWoUwoJKMiKq35ABoJYgC7M09ycnbYv9vG/AqiJJGM6lmt1kdLtiYzLfiYTyjtKAG7F4jGANFePLoCUAD+zd2Bzg1WmYznY6YZwvvlbrD8mElTTy+XG0DgVId5Fmm8uUpQ30cL4eO2g3D+AdVoQ3Z3typpQf+UJ/jWlN//shGSfV8fJlvkxkGgRvHb0N2G+9jdQeo/tfCGCGLs7l5TYFKPUIxbybpqXSDI7zSiUAtcPLrLNg5VvhcHVCAjH0Z2z0lUS2jh05VDy5MyIz7gRXR0bV+3px0oR5n8V7JEhW+vDrkClaX2mm/LiBcHDAYQ/S2+7YW08cUbbe83+ZY8UtITZbO0IHR0qfcxKjHHjyLH+3+cD7wW8PPAgZ91ymcl3A9lxgrJay0b/rQgBWmsQX0QABZoAAAA",
    advkusno: "UklGRpIBAABXRUJQVlA4IIYBAABwCACdASokABIAPtFcpk4oJSMiKqgBABoJbACxHsu7X6rxVThmHPQBhWpdvUgTOYhuji/JpldcSWC5hNGL5Qzudo3dP5TOtuEAQbBkAP7ups7Y0qZrsJX/We8hNeEa6um9cVMP60sNKaV/xnUgNL9zNS3xgoWLiHDfPbdrpX2VBLoVDK8EgBePtLzAHH/wfNwgkff/G6wjbJjDK8pTTu77FRgf0bTBQJOSUZL8p41oQCIkSSwIg7FnLv/Ptjc+bCvtRGutxXt8lyKT79KCSIVwT2r/1GdpOrrDAOtPbwCi0tUTXEoBjEiCAwLoHoRfk3SaD3t0C9FG4eRqoyvJXfja03lBJgacdHYtY78R5d2irI51bccb3uui2Ci/vWAu3qHRZoKH+qHZh06DIbahU8MdvZJzh7N9SU0Pc4dGl1kOC6CzDD1IkVMtF5uiRM9O7zzqKvRBR8XmqyXd54ahS78ya1LdGsk7tLwjNWer1HTu2/3hoeyodUDgo9t3jyQRvwt8IC4AAAA=",
    adhochup: "UklGRlwBAABXRUJQVlA4IFABAAAwBwCdASokABIAPtFYok2oJKKiKqoBABoJZgCsM1pDttTnAGkvaCDkiXankaBzjNZEO40M2hO8+uMJgk8HGId+/AAA/uzf4PqAj8PNt7pJdLYtQUrGQ3KzxLtC8g6/MSSTWH60bdT5ks/v06gwWlLksTGSYPn5nfKsoA9YaUdISBRepHJQ1OqNXGBzmfmCHx2jrWvJvDGdLjgX+F1XkjGthQ7/Ko47mSugm32YwEsGG9wplwbPURexnmtAA6+a4GBVsJ64UIu9PkpYJuN12jx36WQVl4I0yczK4yrX16cUncHiRYzyC7JoSmdZs1QsQ2T9T/hB+8mldjC//5L3GBxm0KovwxtF1jZQckb9oR/E6Le8nPfP871QIPgj7m7A2RBkUhkYEVIUk9WCYonh3QcXWMxCb7rE45SVCymATnMfvB2/9se2TPVYdOx0VAAAAAA=",
  };
  const mobileSizes = "(min-width: 540px) 504px, (max-width: 359px) calc(100vw - 28px), calc(100vw - 36px)";
  const bannerSizes = `(min-width: 1040px) 410px, (min-width: 760px) calc(42vw - 27px), ${mobileSizes}`;
  const catalogSizes = "(min-width: 1040px) 232px, (min-width: 980px) calc((100vw - 112px) / 4), (min-width: 760px) calc((100vw - 96px) / 3), (max-width: 359px) 94px, 112px";
  const bannerDescriptions = {
    adonegin: "Вечер в Онегине. Авторская кухня и особая атмосфера.",
    admasterskaya: "Пицца и итальянская кухня.",
    advkusno: "Любимый вкус в пару касаний. Бургеры, картофель и десерты.",
    adhochup: "Грузинская кухня."
  };

  function path(value) {
    return typeof value === "string" && /^images\/[a-zA-Z0-9_.\/-]+$/.test(value) && !value.includes("..") ? value : "";
  }

  function bannerName(src) {
    const match = /^images\/(adonegin|admasterskaya|advkusno|adhochup|adhochu)\.png$/.exec(src);
    return match?.[1] === "adhochu" ? "adhochup" : match?.[1];
  }

  function preview(src) {
    const name = bannerName(src);
    return name ? `data:image/webp;base64,${bannerPreviews[name]}` : "";
  }
  function bannerDescription(src) { return bannerDescriptions[bannerName(src)] || ""; }

  function attributes(src, kind, staged = false) {
    const match = /^images\/([a-z]+)\.png$/.exec(src);
    const banner = bannerName(src);
    const name = banner || (restaurantPhotos.has(match?.[1]) ? match[1] : "");
    const critical = kind === "banner" || kind === "hero";
    const widths = !name ? [] : (banner ? [640, 800, 1240, 1774] : [300, 680, 1360]);
    const candidates = kind === "catalog" ? widths.slice(0, 2)
      : critical && widths.length > 1 ? (banner ? widths : widths.slice(1)) : [];
    const file = width => `images/optimized/${name}-${width}.webp`;
    const optimized = widths.length > 0;
    const sizes = kind === "catalog" ? catalogSizes : kind === "banner" ? bannerSizes : `(min-width: 760px) 680px, ${mobileSizes}`;
    const srcset = candidates.map(width => `${file(width)} ${width}w`).join(", ");
    const [width, height] = ({ banner: [1774, 887], hero: [680, 180], card: [100, 100], catalog: [112, 122], dish: [400, 300], cart: [82, 82], admin: [64, 64] })[kind];
    return `width="${width}" height="${height}" loading="${critical ? "eager" : "lazy"}" decoding="async" draggable="false" ` +
      (staged ? "" : critical ? 'fetchpriority="high" ' : "") +
      `${staged ? "data-source" : "src"}="${optimized ? file(candidates[0] ?? widths[0]) : src}"` +
      (srcset ? ` sizes="${sizes}" ${staged ? "data-candidates" : "srcset"}="${srcset}"` : "") +
      (optimized ? ` data-original="${src}"` : "");
  }

  function activate(image, priority) {
    if (!image) return;
    if (priority === "high" || image.dataset.source) image.setAttribute("fetchpriority", priority);
    if (!image.dataset.source) return;
    if (image.dataset.candidates) image.srcset = image.dataset.candidates;
    image.src = image.dataset.source;
    delete image.dataset.source;
    delete image.dataset.candidates;
  }

  function retryOriginal(target) {
    if (!target.dataset.original) return false;
    const original = target.dataset.original;
    delete target.dataset.original;
    target.removeAttribute("srcset");
    target.src = original;
    return true;
  }

  document.addEventListener("load", ({ target }) => {
    if (target.tagName === "IMG" && target.classList.contains("promotion__image")) target.classList.add("is-loaded");
  }, true);

  return { path, attributes, preview, bannerDescription, activate, retryOriginal };
})();
