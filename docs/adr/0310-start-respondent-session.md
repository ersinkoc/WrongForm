# ADR 0310 — Dolduran oturumunu açık yayın sürümüne bağla

Durum: Kabul edildi

## Bağlam

Bağlantı ilk okunurken açık olabilir. Form veya bağlantı oturum yazılmadan önce değişebilir.

## Karar

Oturum yazımı aynı tenant transaction'ında bağlantıyı tekrar okur. Önce aktif tenant ve yayımlanmış form, sonra bağlantı paylaşımlı kilitlenir. Yayın sürümü ilk okumadan değişmişse istemci yeni sürümle tekrar başlar. Süresi bitmiş veya duraklatılmış bağlantı yeni oturum oluşturmaz.

`rs_<kimlik>.<32 bayt rastgele>` kanıtı yalnız ilk yanıtta verilir. Veritabanında tam değerin SHA-256 özeti kalır. Başlangıç ve zaman çapası aynıdır. Devam açıksa süre yayın şemasındaki gün sayısıdır. Kapalıysa ilk 24 saattir, erişimde hareketsizlik sınırı yenilenir. Adresin kullanım sayacı gönderime ayrılır.

## Sonuçlar

Dolduran bir yayın sürümü, dil ve başlangıç değerleriyle başlar. Bağlantıyı açmak kullanım hakkı tüketmez.
