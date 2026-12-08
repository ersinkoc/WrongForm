# ADR 0777 — Akış işçisi çökme testi

Durum: Kabul edildi

## Bağlam

Bir akış ilerletme işlemi süreç çökmeden hemen önce kalıcı çıktı yazmaya başlayabilir.

## Karar

- Bütünleşme testinde ayrı Node işlemi gerçek PostgreSQL ile kalıcı akış girdisini alır.
- İşçi efekt yazdıktan sonra commit öncesinde SIGKILL ile sonlandırılır. Test çıktı ve girdi işaretinin geri alındığını doğrular.
- Yeni işlem bağlamında aynı girdi yeniden alınır. Bir giriş ve bir efekt kalıcı hale gelir.

## Sonuçlar

Gerçek işlem kaybında veri tabanı geri alması ve dayanıklı akış girdisinin yeniden teslimi doğrulanır.
