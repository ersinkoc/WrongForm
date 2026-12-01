# 0170 — Form sürüm geçmişi

Durum: Kabul edildi

## Bağlam

Form birden çok yayımlanmış sürüm içerebilir. Form ayrıntıları kullanıcıya bu sürümleri ve güncel olanı göstermelidir.

## Karar

Sürüm listesi ve tek sürüm okuması, formun çalışma alanında `forms:read` ister. Liste en yeni sürümden başlar ve sürüm numarasıyla sayfalanır. Liste yalnız sürüm özeti döndürür. Tek sürüm okuması değişmez şema, şema özeti ve eklenti kilidini de döndürür.

Yönetim uygulaması form ayrıntılarında sürüm, tarih, not ve güncel sürüm işaretini gösterir. Sürümler kayıtlı form taslağından bağımsız okunur.

## Sonuçlar

Sürüm geçmişi, ileride karşılaştırma ve geri yükleme ekranlarının kullanacağı erişim kapsamını sağlar.
