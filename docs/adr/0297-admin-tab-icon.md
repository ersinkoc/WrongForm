# ADR 0297 — Yönetim sekmesindeki WrongForm simgesi

Durum: Kabul edildi

## Bağlam

Chrome yönetim sayfası açıldığında varsayılan sekme simgesini kökten isteyip 404 alıyor. Yönetim kabuğunda WrongForm'un belge simgesi hazır.

## Karar

Yönetim HTML'i aynı simgenin PNG sürümünü `rel="icon"` ile bildirir. Vite dosyayı yönetim paketiyle dağıtır. Simge mevcut yönetim varlığı kurallarıyla sunulur.

## Sonuçlar

Giriş, form listesi ve editör aynı sekme simgesini paylaşır. Tarayıcı simgeyi yönetim belgesinin bildirdiği adresten yükler.
