# ADR 0442 — Hazır dışa aktarma bildirimi

Durum: Kabul edildi

## Bağlam

Çıktı arka planda hazırlanırken kullanıcı dışa aktarma dialogunu kapatabilir. Dosya hazır olduğunda aynı formda bildirim ve varsa hesabına e-posta gerekir.

## Karar

Gelen kutusu, o ekranda başlatılan işler tamamlanana kadar kendi durum uçlarını izler. Hazır sonucu Radix bildirimi ve iş geçmişini açan bağlantıyla gösterir.

`export.completed` tüketicisi, istek sahibi etkin kullanıcıysa ve güncel form izinleri varsa onun hesap adresini kullanır. E-posta, hesabın kuruluşunda geçerli e-posta kanalıyla iletilir. İçerik Türkçe veya İngilizcedir ve form geçmişindeki işe gider. İlk taraf SMTP eklentisinin 0.6.0 sürümü, hazırlanan `export-ready` içeriğini kabul eder. İmzalı indirme adresi ve yanıt verileri e-postaya eklenmez. E-posta kanalı yoksa işlem bildirim üretilmeden tamamlanır. Ağ ve SMTP hataları mevcut olay tekrar kurallarını kullanır.

## Sonuçlar

İş kaydı hazır kaldığı sürece geçmişten bulunur. Adres ve izinler gönderimden önce yeniden okunur. API anahtarı işleri durum uçlarından takip edilir.
