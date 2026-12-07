# ADR 0659 — Yanıt metnini özetle ve sınıflandır

Durum: Kabul edildi

## Bağlam

Özet ve sınıflandırma gönderinin bağlı olduğu yayınla çalışır. Yanıt metni, model düzeyindeki kuruluş gizlilik denetiminden geçmelidir.

## Karar

Sunucu seçilen kök alanları yayından ve alan kataloğundan çözer. Dolu metin yanıtları yalnız korumalı yanıt verisi olarak modele verilir. Hassas ve PII bildiren alanlar bu yükte işaretlenir.

İşlem tek yapılandırılmış yanıt bekler. Özet seçilen dilde ve ayarlanan kelime sınırında olmalıdır. Sınıflandırma yapılandırmada bulunan tek bir anahtar ve 0–1 güven puanı döndürür. Toplam metin girdisi ve model yanıtı bayt sınırını aşarsa üretim reddedilir.

## Sonuçlar

Metin çözümleyici doğrulanmış yapılandırılmış sonuç döndürür. Dosya metni, yetki ve kayıt yaşam döngüsü ayrı görevlerde uygulanır.
