"""オリジナルの16px瓶を拡大する。外部画像やゲーム素材は使わない。"""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).absolute().parents[1]
PIXELS = [
    '................',
    '......bbbb......',
    '.....bddddb.....',
    '......bddb......',
    '.....oggggo.....',
    '......oggo......',
    '.....oghhgo.....',
    '....ogh..hgo....',
    '...ogh....hgo...',
    '...ogllllllgo...',
    '..oghlllclllgo..',
    '..oghlclllllgo..',
    '..oglllllllLgo..',
    '...oglllllLgo...',
    '....oggggggo....',
    '.....oooooo.....',
]
PALETTES = {
    'purple': {'o':'#61546f', 'g':'#c6c6dc', 'h':'#f3f1fc', 'b':'#79604e', 'd':'#bc946e', 'l':'#a078cb', 'L':'#77529e', 'c':'#dfbef7'},
    'teal': {'o':'#405f62', 'g':'#bfd7d5', 'h':'#effbf8', 'b':'#79604e', 'd':'#bc946e', 'l':'#539e9c', 'L':'#327776', 'c':'#b5e3d2'},
}
folder = ROOT / 'assets'
folder.mkdir(exist_ok=True)
images = {}
for name, palette in PALETTES.items():
    base = Image.new('RGBA', (16, 16))
    for y, row in enumerate(PIXELS):
        for x, color in enumerate(row):
            if color != '.':
                base.putpixel((x, y), tuple(bytes.fromhex(palette[color][1:])) + (255,))
    images[name] = base
    for size in (16, 32, 48, 64, 128, 256):
        base.resize((size, size), Image.Resampling.NEAREST).save(folder / f'potion-{name}-{size}.png')
sizes = (16, 32, 48, 64, 128, 256)
variants = [images['purple'].resize((s, s), Image.Resampling.NEAREST) for s in sizes]
variants[-1].save(folder / 'potion.ico', sizes=[(s,s) for s in sizes], append_images=variants[:-1])
variants[2].save(ROOT / 'potion/web/potion.png')
(ROOT / 'potion/web/favicon.ico').write_bytes((folder / 'potion.ico').read_bytes())
preview = Image.new('RGB', (560, 260), '#faf9f7')
draw = ImageDraw.Draw(preview)
draw.rectangle((0,130,560,260),fill='#222126')
for index,(name,base) in enumerate(images.items()):
    for y in (0,130):
        for x,size in zip((25,85,150,220),(16,32,48,64)):
            icon=base.resize((size,size),Image.Resampling.NEAREST)
            preview.paste(icon,(index*280+x-15,y+40),icon)
preview.save(folder / 'comparison.png')
