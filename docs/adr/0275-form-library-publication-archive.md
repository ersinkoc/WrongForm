# ADR 0275 — Form kütüphanesinde güncel yayın ve arşiv

Durum: Kabul edildi

## Bağlam

Form listesinde yayın kimliği bulunuyor. Kullanıcı son yayın numarasını görmek ve formu ayrıntı ekranından arşivlemek istiyor.

## Karar

Liste, güncel yayının numarasını aynı tenant ve forma ait sürüm kaydından okur. Yayını olmayan satırda numara boş kalır. Diğer meta veri uçlarının sözleşmesi korunur.

Arşivleme, çalışma alanında `forms:delete` izni olan kullanıcıya bir onay penceresiyle sunulur. Ayrıntı ekranındaki ETag mevcut arşiv API'sine gönderilir. Çakışmada kullanıcı ayrıntıyı yeniler ve tekrar onaylar.

## Sonuçlar

Başarılı arşiv formu etkin listeden kaldırır. Arşiv kaydı, taslak ve yayın geçmişi veritabanında tutulur.
