import { createViews, VIEW_IMAGE_BASE } from "../web/view.js";
import { createPhotos, NOTE_PHOTO, PHOTO_FAILED } from "../web/photo.js";

let drawCalls = 0;
const makeCanvas = (width, height) => ({
  width,
  height,
  getContext: () => ({
    drawImage: () => {
      drawCalls += 1;
      throw new Error("drawImage must not be called for 0x0");
    },
  }),
});

const views = createViews({ makeCanvas });
let renderCalls = 0;
views.take(
  [{ slot: 0, eye: [0, 0, 5000], target: [0, 0, 0], fov: 1000, width: 160, height: 90 }],
  { aim: () => {}, render: () => { renderCalls += 1; }, source: { width: 0, height: 0 } },
);
if (renderCalls !== 0 || drawCalls !== 0 || views.picture(VIEW_IMAGE_BASE) !== null) {
  console.error("audit_critical_web: view 0x0 guard failed");
  process.exit(1);
}

const photos = createPhotos({ makeCanvas });
const res = photos.take({ width: 0, height: 0 }, [{ kind: NOTE_PHOTO, a: 0, b: 160, c: 90 }]);
if (drawCalls !== 0 || res.length !== 1 || res[0][1] !== PHOTO_FAILED) {
  console.error("audit_critical_web: photo 0x0 guard failed", res);
  process.exit(1);
}

console.log("audit_critical_web: ok");
