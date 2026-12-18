# Графика «За углом»

Для шести фонов и трёх атласов использован встроенный инструмент ImageGen в Codex. Все изображения хранятся локально. Отдельные CLI, ключи API и генерация во время игры не требуются. Ниже сохранены исходные запросы. Повторный запуск может дать другое изображение.

Дневные локации задают план улицы, вывеску и положение кассы. Вечерние варианты переключаются в 17:00 игрового дня. Прозрачные атласы содержат отдельные фигуры, лица для чека, товары и предметы. Код выбирает область атласа, выводит очередь по состоянию сервера и анимирует отдельные объекты через Web Animations API и CSS. Сам интерфейс, шрифты, графики, числа и текст чеков отрисовывает браузер.

Знаки навигации взяты из [Lucide](../web/art/LUCIDE-LICENSE.txt). Копии лицензий Onest, Unbounded и IBM Plex Mono находятся рядом с файлами [шрифтов](../web/fonts). Звуки создаёт [Web Audio](../web/fx.js).

## Дневной ларёк

[kiosk.png](../web/art/kiosk.png)

```text
Use case: illustration-story. Create the final original playable BACKGROUND PLATE for a gorgeous 2D pixel-art shopkeeper game. WIDE LANDSCAPE 2.12:1 aspect ratio, edge-to-edge scene, full bleed. This is the actual game location, not concept art or a screen mockup. A luminous, summery street corner in a nostalgic residential Eastern European neighborhood. Orthographic, eye-level side-scroller view from across the pavement, straight-on and very slightly above. The hero: a gorgeous tiny mint-turquoise and teal corrugated metal grocery kiosk with a shallow flat roof, warm buttercream trims, tomato red and vanilla striped scalloped canvas awning, and a LARGE readable off-white pixel letter sign "ПРОДУКТЫ" (exactly П Р О Д У К Т Ы in Cyrillic, only text in the whole image) centered on a wide red enamel sign above the awning. The kiosk is seen fully, stands just LEFT of center, covers about 49% of the width and 68% of the height; center of booth x=43%. Its flat base is at y=77% of image. Open serving window with a friendly small pixel female clerk in a green apron with auburn hair bun behind counter around x=42%, pretty warm little shelves packed with lines of colored bottles and bakery loaves, yellow light inside. Wooden produce crates with oranges, red tomatoes, green apples, and a jar of cheerful sunflowers on its left, a side drinks fridge on the right, a little plump sleeping ginger cat on roof edge. Beyond the booth: tall wonderfully lush and dappled sunlit lime deciduous trees framing both sides, a bicycle leaning on an old iron fence to left, wooden park bench and a lamppost to right, distant pastel block flats with tiny balconies, a few overhead wires disappearing into turquoise summer sky with creamy cumulus clouds. Strong depth, sky showing along top. Bottom 23 percent is a CLEAR, empty continuous golden cream slab sidewalk with painterly groupings of crisp dappled tree shadows and curb at very bottom, enough space for moving characters to be added later. NO PEOPLE OTHER THAN CLERK, no customers, no vehicles except bike, NO UI AT ALL. Meticulously hand-placed bold pixel clusters, premium cozy indie 16-bit pixel art, large crisp square visible pixels, at a base resolution of about 430 by 202 then upscaled nearest neighbor. Beautiful art direction, unified limited palette, deep inky aubergine darks, intense warm sunlight and cool teal colored shadows, playful and inviting. Clear discrete tones, hard edges, detailed yet legible. No smooth vector lines, no blur, no grunge, no gradients, no raster noise, no antialias, no text outside the one sign, no borders or frame.
```

## Магазин после расширения

[shop.png](../web/art/shop.png) · Исходные изображения [kiosk](../web/art/kiosk.png)

```text
Use case: precise-object-edit. Make the SECOND STAGE BACKGROUND for this original pixel art shopkeeper game using the first-stage plate as the art direction. Keep same aspect ratio, framing, crisp bold pixel clusters and the same summery sunlit neighborhood with its trees, fence, bicycle, lamppost, apartment blocks, sidewalk and light. The little metal booth has expanded into a much larger attractive single-story local GROCERY STORE, with light honey brick walls, some seafoam teal enamel trim and a turquoise low stepped rooftop, a red and cream striped awning and a prominent red sign with big cream Cyrillic lettering "ПРОДУКТЫ". This new store spans from 9% to 77% of the width, base of the store exactly where it used to be at 78% of picture height. The new building has a real, wide open glazed entrance with a light spilling onto the sidewalk, and large glass shop windows, warm shelves of beautiful colored foods visible through the glass. Keep a little counter and a visible friendly auburn hair bun female clerk behind it on the left through the glass. Keep the ginger cat on roof. Add little strings of festival pennants, produce baskets and two planters by the entrance. Make the upgrade clearly feel impressive and richer even at small size. Foreground: keep bottom quarter clear and EMPTY for game characters. The ONLY letters anywhere are ПРОДУКТЫ on the store sign, perfectly spelled in Cyrillic as in the reference. No patrons, no UI elements, no overlays, no watermarks, no realistic textures; keep dark outlines, visible chunky square pixels, finely controlled joyful palette. Wide 2.12:1 landscape.
```

## Филиал на набережной

[river.png](../web/art/river.png) · Исходные изображения [shop](../web/art/shop.png)

```text
Use case: illustration-story. New matching pixel art location plate for the game. Keep widescreen 2.12:1 shape, composition, scale and hand-placed square pixel art style. This is the player's second big store in a DIFFERENT neighborhood, on the sunny riverfront! Reimagine this building as a two-floor eye-catching turquoise-trimmed pale cream brick corner store taking up the left 65% of the image. Strong red and cream striped awning and an instantly readable sign "ПРОДУКТЫ" in blocky ivory Cyrillic on a big red enamel background. Flower boxes under two upstairs windows, a small round orange cat emblem beside sign. Friendly female clerk at counter through large left display window at x=33%, counter packed with colorful pixel goods, warm interior. Keep a little ginger cat lounging above the sign. Wide glass entrance. To the right, the row of apartment buildings is replaced by a fabulous sparkling blue river with a little white passenger ferry, elegant low arch bridge in distance, pink rooftops on the far bank and lots of sky with clouds and gulls. Lush green leafy tree on right edge, clean sunlit summer day with vivid light. Dark iron river railing. IMPORTANT foreground paved area is in same place: ground level at 77% height, lower 23% totally clear sidewalk with sunny patches of tree shade to add moving sprites later. No customers or people other than the small clerk, no cars, no borders, no interface, no lettering anywhere except the exact sign "ПРОДУКТЫ". Keep same rich dark outlines, deliberate clusters of clear chunky pixels, bright intense warm sunshine and soft teal shadows.
```

## Ларёк вечером

[kiosk-night.png](../web/art/kiosk-night.png) · Исходные изображения [kiosk](../web/art/kiosk.png)

```text
Use case: lighting-weather. Edit only the lighting and time of day on the supplied original 2D pixel-art grocery game background. It is the same location and the same camera at 19:30 on a beautiful late summer evening in the blue hour. Preserve the exact layout, all objects and their original pixel art outlines, existing sign letters "ПРОДУКТЫ", buildings, ground plane, trees, bench, clerk, bicycle and cat, every character position, include the same amount of pavement at the bottom, exact 2.12:1 aspect ratio. Do not zoom, pan or crop at all. The sky is atmospheric periwinkle indigo with a few bright peach-pink sunset clouds. Bright warm tungsten lighting shines from inside the shop, the glowing streetlight on the right, and tiny apartment windows. A beautiful warm pool of amber light on the pavement, rich teal-blue purple shadows, lit foliage highlights here and there, luminous high contrast in the center. Make this feel magical and cozy, clean and clear at thumbnail size, not dark or too saturated. Maintain highly crafted chunky square pixel clusters, 16-bit pixel art game sprite style, no blur, no smooth gradients, no noise or fake pixel filter. No other people, no added text, no cars, no additional elements and no UI.
```

## Магазин вечером

[shop-night.png](../web/art/shop-night.png) · Исходные изображения [shop](../web/art/shop.png), [kiosk-night](../web/art/kiosk-night.png)

```text
Use case: lighting-weather. Edit only the lighting and time of day on the FIRST supplied original 2D pixel-art grocery game background. It is the same location and the same camera at 19:30 on a beautiful late summer evening in the blue hour. Preserve the exact layout, all objects and their original pixel art outlines, existing sign letters "ПРОДУКТЫ", buildings, ground plane, trees, bench, clerk, bicycle and cat, every character position, include the same amount of pavement at the bottom, exact 2.12:1 aspect ratio. Do not zoom, pan or crop at all. The sky is atmospheric periwinkle indigo with a few bright peach-pink sunset clouds. Bright warm tungsten lighting shines from inside the shop, the glowing streetlight on the right, and tiny apartment windows. Use image 2 only as a lighting and palette reference, do not copy any buildings or objects from it. Image 1 must retain the full size upgraded grocery building with its double glass entrance. A beautiful warm pool of amber light on the pavement, rich teal-blue purple shadows, lit foliage highlights here and there, luminous high contrast in the center. Make this feel magical and cozy, clean and clear at thumbnail size, not dark or too saturated. Maintain highly crafted chunky square pixel clusters, 16-bit pixel art game sprite style, no blur, no smooth gradients, no noise or fake pixel filter. No other people, no added text, no cars, no additional elements and no UI.
```

## Филиал вечером

[river-night.png](../web/art/river-night.png) · Исходные изображения [river](../web/art/river.png), [kiosk-night](../web/art/kiosk-night.png)

```text
Use case: lighting-weather. Edit only the lighting and time of day on the FIRST supplied original 2D pixel-art grocery game background. It is the same location and the same camera at 19:30 on a beautiful late summer evening in the blue hour. Preserve the exact layout, all objects and their original pixel art outlines, existing sign letters "ПРОДУКТЫ", buildings, ground plane, trees, bench, clerk, bicycle and cat, every character position, include the same amount of pavement at the bottom, exact 2.12:1 aspect ratio. Do not zoom, pan or crop at all. The sky is atmospheric periwinkle indigo with a few bright peach-pink sunset clouds. Bright warm tungsten lighting shines from inside the shop, the glowing streetlight on the right, and tiny apartment windows. Use image 2 only as a lighting and palette reference, do not copy any buildings or objects from it. Image 1 must retain the full size upgraded grocery building with 2nd floor and riverfront and boat. Warm light reflects off the indigo river. A beautiful warm pool of amber light on the pavement, rich teal-blue purple shadows, lit foliage highlights here and there, luminous high contrast in the center. Make this feel magical and cozy, clean and clear at thumbnail size, not dark or too saturated. Maintain highly crafted chunky square pixel clusters, 16-bit pixel art game sprite style, no blur, no smooth gradients, no noise or fake pixel filter. No other people, no added text, no cars, no additional elements and no UI.
```

## Восемь покупателей

[neighbors.png](../web/art/neighbors.png)

```text
Use case: stylized-concept. A TRANSPARENT sprite atlas of EIGHT distinct, extremely appealing original pixel art NPCs for a cozy neighborhood grocery game. Landscape canvas, exactly 4 equidistant columns by 2 rows. EXACTLY ONE WHOLE character centered in each cell with generous fully transparent gap and all feet on a shared baseline in each row. No shadows or background. Full body from hair to shoes. All people standing naturally in a queue facing LEFT, three-quarter side view towards the left, so noses point left but both eyes still discernible. Have them look cheerful and personable, small smiles, blush, subtle dark pixel eyes and thick dark aubergine outlines. Excellent clean premium 16-bit pixel art, visible crisp chunky square pixels, each figure at native scale about 38 pixels wide and 70 pixels high, 1:3.3 head to body proportions, not too chibi. Limited palette, high contrast, no blur, no flat vector style. Bright warm daytime. They are adult neighbors on their way home from grocery shopping.
Top row left to right:
1 a stylish young adult woman with auburn ponytail, sunflower yellow short sleeve tee under blue denim dungarees, sneakers and small red crossbody satchel;
2 friendly man with dark brown short hair in forest green t-shirt, blue jeans, dark shoes, tan backpack;
3 gray hair granny with bun, glasses in purple cardigan and plum skirt with wicker shopping basket in hand;
4 dark-haired woman in a red short sleeve summer dress with white polka dots, white shoes and straw sunhat.
Bottom row left to right:
5 dark-haired young man in red cap worn backwards and yellow hoodie with navy trousers;
6 brown-skinned woman with bouncy black curly hair, hoop earrings, mint green top and dark jeans;
7 stout bald older man with gray mustache, striped sailor t-shirt, jeans, cloth shopping bag;
8 hip young woman short blue-black bob haircut, round glasses, pink hoodie, light blue jeans, canvas tote.
ABSOLUTE TRANSPARENT background behind all characters, no white or checkerboard, no text, no lines, no backdrop, no extra elements, no landscape, no floor or ground shadows. Do not crop or touch.
```

## Двенадцать товаров

[groceries.png](../web/art/groceries.png)

```text
Use case: stylized-concept. A TRANSPARENT BACKGROUND, orderly PIXEL ART video game item sprite sheet. Exactly 12 bright gourmet grocery inventory sprites, a regular grid exactly FOUR columns by THREE rows. Canvas 4:3 landscape. Centers at 12.5%,37.5%,62.5%,87.5% width; 16.66%,50%,83.33% height. Each icon is a large readable single grocery product at the precise center of its own invisible square cell, same visual scale and occupies 70 percent of that cell, generous padding of transparent pixels on all sides. Match a handcrafted 16-bit pixel art game. Beautiful high contrast appetizing colors, bold dark brown-purple chunky stair-stepped pixel outlines, bright highlights, simple clusters, visible square 24x24 native pixel forms enlarged nearest neighbor. Slight isometric 3/4 view from above. NO text, no writing or letters whatsoever, no faces, no containers except listed packaging, no shadows, no sparkles or frames. NO scenery. No extra icons.
Row 1 left to right: (1) plump whole golden white bread loaf with 3 diagonal cuts lying slightly diagonally, (2) upright white and sky blue gable-top milk carton with white drop on blue panel, (3) single shiny bright red ripe apple with green leaf, (4) yellow Swiss cheese wedge with holes.
Row 2 left to right: (5) tall orange juice carton with green cap, orange slice symbol; (6) partially unwrapped dark chocolate bar in bright red wrapper with silver foil revealing 4 chocolate squares at top; (7) paper bag of coffee with dark coffee bean emblem; (8) golden buttery crescent croissant.
Row 3 left to right: (9) bunch of purple grapes with green leaf; (10) glass pot of golden honey with red gingham cloth lid; (11) green glass lemonade bottle with a yellow lemon on the label; (12) one triangular slice of pink strawberry layer cake topped with strawberry. Transparent alpha behind all twelve. Cleanly separated, NO gridlines.
```

## Предметы и персонажи для интерфейса

[hud.png](../web/art/hud.png)

```text
Use case: stylized-concept. A TRANSPARENT BACKGROUND, orderly PIXEL ART video game item sprite sheet. Exactly 8 very clean, charming inventory sprites, a regular grid exactly FOUR columns by TWO rows. Canvas 2:1 landscape. Centers at 12.5%,37.5%,62.5%,87.5% width; 25% and 75% height. Each separate sprite is centered inside its equal invisible square cell, same visual scale and occupies 70 percent of that cell, generous padding of transparent pixels on all sides. Match a handcrafted 16-bit pixel art game. Beautiful high contrast colors, bold dark brown-purple chunky stair-stepped pixel outlines, bright highlights, simple clusters, visible square 24x24 native pixel forms enlarged nearest neighbor. Slight 3/4 view from above. NO text, no writing or letters whatsoever, no ground shadows, no sparkles or frames. NO scenery. No extra icons.
Row 1 left to right: (1) mint-green old-fashioned electronic cash register machine with keys and a small black display, (2) three shiny yellow gold coins stacked with one coin propped up, (3) small neat stack of green banknotes held together with a cream band, (4) closed cardboard shipping box with wide golden yellow packing tape.
Row 2 left to right: (5) cute iconic cheerful orange tabby CAT HEAD facing forward, simple expressive eyes and white muzzle, pointed ears, pink cheeks, no body, logo quality for the game's app icon, (6) compact brown leather wallet with small brass clasp and a green bill sticking up, (7) small white delivery van with turquoise cab facing left, (8) tiny cute mint green grocery kiosk storefront with a red and white striped awning and a window. Transparent alpha behind all eight. Fully separated by generous blank areas, NO gridlines.
```
