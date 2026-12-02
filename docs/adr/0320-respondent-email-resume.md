# ADR 0320 — E-posta bağlantısıyla kaydedilmiş taslağa dön

Durum: Kabul edildi

## Bağlam

Yanıt sahibi aynı taslağı başka tarayıcıda açabilir. E-posta istemcileri ve tarayıcılar bağlantı adresini önceden okuyabilir.

## Karar

Gönderim, geçerli oturum bearer kanıtı, kaydedilmiş taslak ve yayında etkin e-posta devamı gerektirir. Kurulum adresi ve mevcut e-posta kanalı kullanılır. Saat başına IP 30, oturum 3, alıcı 3 gönderim sınırı vardır. Alıcı hız anahtarı mevcut HMAC katmanına girer. Kanıt 32 bayt rastgele değerdir. Saklanan SHA-256 özeti son gönderimi temsil eder ve oturumla birlikte zaman aşımına uğrar. Gönderim hatasında yalnız o gönderimin geçerli özeti iptal edilir.

GET ve HEAD onay belgesini gösterir. POST onayı IP başına 30/10 dk ile sınırlıdır. Oturum satırı kilitlenir, bağlantı kanıtı silinir ve bearer özeti yenilenir. İlk yayın, zaman, dil, taslak ve bağlantı kapsamı aynı kalır. Yeni bearer yalnız yanıtta döner.

Onay belgesi kişisel veri ve yanıt içermez. Yalnız oturumun kilitli yayın sürümü için doğrulanmış import map taşır. Başarılı onaydan sonra kanıt adres çubuğundan çıkarılır. Motor kaydedilmiş sayfaya hâlâ erişilebiliyorsa güncel gezinme kurallarıyla ziyaret sırasını ilk sayfadan yeniden kurar.

Doldurma arayüzündeki devam penceresi etkin seçenekte görünür. İstekten önce son taslak yazılır. Teslim hatasında adres ve taslak korunur. Başarı pencerede duyurulur.

## Sonuçlar

Bağlantı tarayıcı önizlemesinde harcanmaz. Yanıt sahibi eski açık sekmeleri kapatıp yeni tarayıcıda devam edebilir.
