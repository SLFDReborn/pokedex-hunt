"""Art fingerprints for the variant builder: a 24x24 grayscale copy of the illustration area of each card image, normalised to mean 0 and
deviation 1, so two printings of the same drawing correlate close to 1 whatever their frame, stamp, text or finish.

Usage: python art-fingerprint.py <folder> < ids.json      (ids.json: ["3048", "3229", ...]; the images are <folder>/<id>.jpg)
Prints a JSON object {id: [576 numbers]} for the images that could be read."""
import json
import math
import sys
from pathlib import Path

from PIL import Image

SIZE = 24
# Left, top, right and bottom of the illustration as a fraction of the card: frames, names, texts and stamps fall outside.
BOX = (0.12, 0.08, 0.88, 0.54)


def fingerprint(path):
    with Image.open(path) as image:
        width, height = image.size
        crop = image.convert("L").crop((int(width * BOX[0]), int(height * BOX[1]), int(width * BOX[2]), int(height * BOX[3])))
        values = list(crop.resize((SIZE, SIZE), Image.BOX).getdata())
    mean = sum(values) / len(values)
    deviation = math.sqrt(sum((v - mean) ** 2 for v in values) / len(values)) or 1.0
    return [round((v - mean) / deviation, 4) for v in values]


def main():
    folder = Path(sys.argv[1])
    result = {}
    for card_id in json.load(sys.stdin):
        path = folder / f"{card_id}.jpg"
        try:
            result[str(card_id)] = fingerprint(path)
        except Exception:  # a missing or broken image just has no fingerprint
            continue
    json.dump(result, sys.stdout)


if __name__ == "__main__":
    main()
