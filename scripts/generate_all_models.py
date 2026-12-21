"""Master headless Blender 5.3 generator for all 22 bespoke AETERNA .glb assets."""
import os
import sys
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import clear_scene, create_shared_materials
from gen_nature_models import generate_all_nature
from gen_character_models import generate_all_characters
from gen_building_models import generate_all_buildings


def main():
    t0 = time.time()
    project_root = os.path.dirname(SCRIPT_DIR)
    out_base = os.path.join(project_root, 'public', 'models')
    os.makedirs(out_base, exist_ok=True)

    print("=== AETERNA Bespoke Blender 5.3 .glb Asset Pipeline ===")
    clear_scene()
    mats = create_shared_materials()

    generate_all_nature(out_base, mats)
    generate_all_characters(out_base, mats)
    generate_all_buildings(out_base, mats)

    # Verify all exported .glb files
    total_bytes = 0
    count = 0
    for root, _, files in os.walk(out_base):
        for fn in sorted(files):
            if fn.endswith('.glb'):
                count += 1
                total_bytes += os.path.getsize(os.path.join(root, fn))

    print(f"=== DONE: {count} .glb assets ({total_bytes / (1024 * 1024):.2f} MB) in {time.time() - t0:.2f}s ===")


if __name__ == '__main__':
    main()
