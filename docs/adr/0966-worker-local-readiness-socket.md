# ADR 0966 — Worker için yerel hazırlık soketi

Durum: Kabul edildi

## Bağlam

Kubernetes, geçen bir hazırlık sondasına göre eski podu döndürebilir. Worker kuyruk tüketicileri kurulmadan yeni podun hazır sayılması hizmeti kesintiye uğratabilir.

## Karar

Linux worker isteğe bağlı `--worker-readiness-socket` ile pod ağ alanında soyut bir Unix soketine bağlanır. Soket kuyruk ve işçiler başladıktan sonra bağlantı kabul eder. Drenajın ilk adımında dinlemeyi bırakır. Helm sondası yalnız pod içinde bağlantı kurar.

## Sonuçlar

Hazırlık durumu TCP üzerinden sunulmaz ve dosya sisteminde eski işaret bırakmaz. Soket ayarı olmayan dağıtımlarda worker'ın mevcut başlatma yolu devam eder.
