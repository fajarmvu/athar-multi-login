"""Ikon Athar Multi Login: huruf A putih di kotak biru sistem, sudut membulat kecil."""
from PIL import Image, ImageDraw, ImageFont

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=72, fill=(15, 108, 189, 255))
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 340)
d.text((S / 2, S / 2 + 8), "A", font=font, fill=(255, 255, 255, 255), anchor="mm")
img.save("build/icon.png")
img.save("build/icon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icon.png + icon.ico dibuat")
