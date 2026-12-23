# ADR 1671 — Kurulumun ana anahtarını değiştir

Durum: Kabul edildi

## Bağlam

ADR 1670, 1.0 öncesinde ana anahtarın değiştirilebilmesini ister. Anahtardan üç tür değer türer: saklanan zarflar, kısa ömürlü imzalar ve saklanan özetlerle postalanmış bağlantılar. Bazı zarfların adresi saklanmayan bir istemci değerine bağlıdır. Doğrulanmış telefon özeti de düz değer olmadan yeniden hesaplanamaz.

## Karar

`wrongform encryption replace-master-key` bütün süreçler durmuşken çalışır. Yapılandırılmış anahtarın kayıtlı değerleri açtığını doğrular. Ardından tek işlemde yeni sürümü etkinleştirir ve önceki anahtarları yeni anahtarla mühürleyip `core.secrets` içinde saklar.

Komut sonra ortak ve ayrılmış veritabanlarında kurulum ve kuruluş sırlarını, yanıt anahtarlarını, iki aşamalı doğrulama tohumlarını, makbuz adreslerini ve ödeme zarflarını yeni anahtarla yeniden şifreler. Her parti ayrı işlemdir. Aynı komut kaldığı yerden devam eder.

Yeni zarflar ve kısa ömürlü imzalar etkin anahtarı kullanır. Saklanan özetler ile postalanan bağlantılar ilk anahtardan türemeyi sürdürür. Sunucu, etkin olmayan bir anahtarla başlamaz.

## Sonuçlar

- Yarıda kalan değişimden sonra yeni anahtar bütün değerleri okur.
- Eski anahtar tek başına sunucuyu başlatamaz ve yeniden şifrelenen değerleri açamaz.
- Tekrar kayıtları, bekleyen davet ve ekip bildirimleri, sabitlenmiş analiz planları yeniden şifrelenmez. Eski anahtarı ve veritabanının kopyasını birlikte ele geçiren kişi bunları açabilir, özetlere karşı adres deneyebilir ve bağlantı üretebilir.
- Değişimden önceki yedekler eski anahtarı gerektirir.
- Yönetim oturumları sonlanır, çünkü CSRF değerleri eski anahtarla imzalıdır. Kısa ömürlü dosya bağlantıları da geçersiz olur.
