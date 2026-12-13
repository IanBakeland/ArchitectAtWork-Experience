// The name tags of a formed material: two small dark boxes under its own name, beside the
// photo, the most specific category above "Stand N". Not in the TD file (DESIGN.md §12).
// words.js places them, network.js writes them; drawn last, on top of the finished image
// (after the bloom, so they stay crisp), without the names' dark halo.
//
// tags  = the tag texts (photos.js createTextTexture: left-aligned after a padding), .r, v up
// hands = per-frame hand data (network.js), one column per word:
//         row 6 = (word alpha, ...), row 7 = (x, y, angle, fade): (x, y) = the top inner
//         corner of the two boxes, the one at the photo; row 8 = (layer, width, layer, width)
//         of the upper and lower tag, width in tag heights, negative = the box reaches left
// uv    = screen position 0..1 (v down)
// view  = (camera x, camera y, wall width, wall height) in meters
// look  = (tag height (m), pixel size (m), 0, 0)
// Output: premultiplied colour.
fn tags(
	tagTexts: texture_2d_array<f32>,
	tagSampler: sampler,
	hands: texture_2d<f32>,
	uv: vec2f,
	view: vec4f,
	look: vec4f
) -> vec4f {
	let p = view.xy + (vec2f(uv.x, 1.0 - uv.y) - 0.5) * view.zw;
	let ts = vec2f(textureDimensions(tagTexts, 0));
	let th = look.x;
	var acc = vec4f(0.0);
	for (var i = 0; i < MAX_WORDS; i++) {
		let A = textureLoad(hands, vec2i(i, 7), 0);
		let B = textureLoad(hands, vec2i(i, 8), 0);
		let fade = A.w * textureLoad(hands, vec2i(i, 6), 0).x;
		if (fade <= 0.002) {
			continue;
		}
		let d = p - A.xy;
		let c = cos(A.z);
		let s = sin(A.z);
		let l = vec2f(c * d.x + s * d.y, -s * d.x + c * d.y);
		for (var j = 0; j < 2; j++) {
			let w = select(B.y, B.w, j == 1) * th;     // signed box width (m)
			if (w == 0.0) {
				continue;
			}
			// from the box's bottom left corner; the second box under the first
			let q = vec2f(l.x - min(w, 0.0), l.y + th + f32(j) * th * (1.0 + GAP));
			// coverage of the box, anti-aliased over one pixel (the boxes are tilted)
			let inside = min(min(q.x, abs(w) - q.x), min(q.y, th - q.y));
			let box = clamp(inside / look.y + 0.5, 0.0, 1.0);
			if (box <= 0.0) {
				continue;
			}
			let layer = i32(select(B.x, B.z, j == 1) + 0.5);
			let a = textureSampleLevel(tagTexts, tagSampler, vec2f(q.x / th * ts.y / ts.x, q.y / th), layer, 0.0).r;
			// white text over the box, premultiplied
			let al = box * fade;
			let col = mix(BOX * BOX_ALPHA, TEXT, a) * al;
			let alpha = mix(BOX_ALPHA, 1.0, a) * al;
			acc = vec4f(col, alpha) + acc * (1.0 - alpha);
		}
	}
	return acc;
}

const MAX_WORDS = 6;                          // word slots (words.js MAX_WORDS)
const GAP = 0.14;                             // between the two boxes, in tag heights
const BOX = vec3f(0.05, 0.045, 0.04);         // almost black, warm
const BOX_ALPHA = 0.88;
const TEXT = vec3f(0.95, 0.92, 0.86);         // the names' warm off-white (words.wgsl)
