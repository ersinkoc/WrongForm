# ADR 0947 — İş akışı koşulunun sabit kuruluş betiği

Durum: Kabul edildi

## Bağlam

İş akışı koşulları kuruluşun kendi saf hesaplamasını kullanabilir. Yayınlanan koşul, etkin betik sürümü sonradan değişse de aynı sonucu vermelidir.

## Karar

Başlatma ve geçiş koşulları etkin `condition` betiğini `tenant.<ad>(...)` olarak çağırır. İş akışı yayını yalnız kullanılan betiklerin kimlik, sürüm ve kaynak özetini saklar. Çalıştırma kaynağı yalnız sunucuda çözer ve betiğe ifade argümanları ile dil ayarını verir. Beklenen sonuç boolean'dır.

## Sonuçlar

Hata ya da farklı sonuç türü mevcut ifade hata yolunu kullanır. Simülasyon, taslaktaki güncel koşul listesini kullanır. Mevcut yayımların boş betik kilidi davranışıyla uyumluluğu sürer.
