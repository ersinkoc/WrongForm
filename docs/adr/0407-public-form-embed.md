# ADR 0407 — Genel formun gömülü görünümü

Durum: Kabul edildi

## Bağlam

Dış siteye gömülen form, doğrudan açılan formun ve yönetim uygulamasının güvenlik politikalarını etkilemeden kendi çerçeve iznini gerektirir.

## Karar

Yalnız yayımlanmış genel form, `wf-embed=1` ve geçerli bir `wf-parent` origin'i ile gömülü belgeyi üretir. İzin listesi eşleşmesi yayımlanmış sürüm ayarından okunur. Boş liste HTTP veya HTTPS kaynakları kabul eder. Dolu listedeki geçersiz değerler güvenli biçimde yok sayılır ve liste bir izne dönüşmeden önce tam origin'e normalleştirilir.

Tarayıcıdaki her iki taraf pencere kaynağı ve origin'i kontrol eder. Mesaj hedefleri kesin origin kullanır. Boyut, sayfa ve yanıt kimliği/sıra numarası gibi tanımlı alanlar taşınır. Yanıt değerleri, oturum kanıtları ve kişisel veriler mesaj gövdesine girmez.

## Sonuçlar

Normal form açılışı, oturum sürdürme ve özel linkler mevcut çerçeve politikasını kullanır. Dış site gömme ayarı yalnız yayımlandıktan sonra etkili olur. CSP çerçevenin tüm atalarını tarayıcıda denetler.
