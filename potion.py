"""Potionの起動。"""

if __name__ == "__main__":
    import sys
    if '--convert-worker' in sys.argv:
        from potion.conversion_worker import main
    else:
        from potion.app import main
    raise SystemExit(main())
