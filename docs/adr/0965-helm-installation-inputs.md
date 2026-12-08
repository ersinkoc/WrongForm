# ADR 0965 — Helm kurulumunun bağlantı ve dosya girdileri

Durum: Kabul edildi

## Bağlam

Kubernetes kurulumunda API ve worker süreçleri ayrı ölçeklenir. Veritabanı rollerini, kurulum anahtarlarını ve dosya deposunu kurulum sahibi yönetir.

## Karar

Chart, hazır PostgreSQL bağlantılarını ve WrongForm ayarını mevcut bir Secret'tan salt okunur dosyalar olarak alır. Dosya işlemleri yapılandırılmış özel nesne deposunda veya önceden sağlanmış ortak bir PVC'de çalışır. İsteğe bağlı belge servisi ayrı Secret ve yalnız worker'dan gelen bağlantılara açık dahili Service kullanır. API ve worker aynı uygulama imajını farklı çalışma kiplerinde çalıştırır.

Belge servisi etkinse `renderer` adı mevcut özel PDF taşıma kuralındaki kökeni korur. Aynı Kubernetes namespace içinde bu ad tek bir WrongForm sürümüne ayrılır.

## Sonuçlar

Dağıtım bağlantı ve anahtar değerlerini Helm sürüm geçmişine yazmaz. Kurulum sahibi her bağımlılığın yaşam döngüsünü bağımsız yönetebilir.
