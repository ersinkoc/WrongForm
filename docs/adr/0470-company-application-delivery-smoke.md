# ADR 0470 — İş başvurusunun teslim zincirini ayrı kurulumda sına

Durum: Kabul edildi

## Bağlam

Başvuru akışı tarayıcı, özel dosya, kuyruk ve bildirim bileşenlerinden geçer. Teslim provası aynı iki başvuruyu bütün bileşenlerde izlemelidir.

## Karar

Prova için ayrı bir Docker Compose kurulumu başlatılır. Demo kuruluş ve form normal kurulum komutu ile form API'sinden hazırlanır. Mailpit ve yalnız bu kuruluma tanımlı HTTPS alıcısı sentetik teslimleri kabul eder. Prova ham webhook gövdesini SDK ile doğrular, iki başvurunun alındı e-postasını okur, gelen kutusunda birini filtreler ve ikisinin XLSX çıktısını indirir.

## Sonuçlar

Her koşuda yeni test başvuruları kullanılır. Prova kapanınca kendisinin oluşturduğu Compose hizmetleri ve volume'ları kaldırılır. Faz 3 çıkış kapısı bağımlılıklarıyla birlikte açıkça izlenir.
