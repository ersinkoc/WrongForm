# ADR 0406 — Kuruluş alan adı kaydı

Durum: Kabul edildi

## Bağlam

Alan adı, sahiplik kanıtından önce tenant kaydı ve plan sınırı gerektirir. Aynı alan adının birden fazla etkin sahibine izin verilemez.

## Karar

Hostname, port ve yol içermeyen ASCII DNS adına dönüştürülür. Etkin kayıtlar hostname üzerinde tekildir. Plan sınırı doğrulanmayı bekleyen ve doğrulanan etkin kayıtların tamamını sayar. Kurulumun ana hostname'i ayrılmıştır.

Kanıt değeri rastgele oluşturulur. Tabloda özeti, tenant sır deposunda doğrulama için gerekli değer saklanır. `domains:manage` izni ayrıntıda kanıtı okuyabilir. Arşivleme geri alınabilir ve etkin hostname rezervasyonunu kaldırır. Geri açma kotayı tekrar kontrol eder, sahiplik doğrulamasını sıfırlar ve yeni kanıt üretir.

## Sonuçlar

Yönetim çağrıları RLS ve revizyon ETag'i ile sınırlanır. Arşivli kayıt, eski doğrulama kanıtıyla TLS izni veremez.
