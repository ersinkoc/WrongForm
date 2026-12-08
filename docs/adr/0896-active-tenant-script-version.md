# ADR 0896 — Etkin betiği değişmez sürüme bağla

Durum: Kabul edildi

## Bağlam

Betik düzenleyicisinde son taslak ve kuruluşun kullanıma aldığı sürüm ayrı ilerlemelidir.

## Karar

Kuruluş yönetim oturumu güncel ETag ile açık bir sürüm seçer. Kaynağın varsayılan fonksiyonu QuickJS yalıtımında denetlenir. Betik başlığı etkin sürümü aynı kuruluş ve betiğin sürüm tablosuna ilişkiler. Son taslak bundan bağımsızdır.

## Sonuçlar

Düzenleme etkin kaynağı değiştirmez. Etkinleştirme aynı işlemde denetlenir. Form yayımlama daha sonra bu sürümü kendi kilidine kopyalayabilir.
