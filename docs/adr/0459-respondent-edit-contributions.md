# ADR 0459 — Dolduranın düzenleme ekranında yayın katkıları

Durum: Kabul edildi

## Bağlam

Süreli düzenleme bağlantısının özgün katılımcı oturumu artık etkin olmayabilir. Yayımdaki dinamik seçenek ve uzak doğrulama kuralları aynı bağlamda çalışmalıdır.

## Karar

Seçenek ve uzak doğrulama uçları aynı düzenleme kanıtını ve güncel yanıt revizyonunu ister. Alan yolu, düzenleme değerleri ve arama metni ya da doğrulayıcı kimliği alınır. Sunucu özgün yayındaki etkin alanı ve kilitli değerleri kullanır. Eklenti parametreleri yayın ifadelerinden üretilir. Veri seti araması geçerli seçimi korur.

Tarayıcı bekleme ve yeniden deneme durumlarını gösterir. Eski istek iptal edilir ve daha önceki değerin sonucu uygulanmaz. Kaydetme tüm kuralları sunucuda yeniden çalıştırır.

## Sonuçlar

Özgün oturumun kanıtı uzatılmaz. Yeni yükleme ve doğrulama kanalı açılmaz. Düzenleme bağlantısı mevcut yanıtla sınırlı kalır.
