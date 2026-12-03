# ADR 0415 — Yayımlanmış dataset seçeneklerini önekle arama

Durum: Kabul edildi

## Bağlam

Yayımlanmış bir alan dataset değer ve etiket kolonlarını seçebilir. 100.000 satırlık bir kaynağı tarayıcıya taşımak, yanıt sürelerini ve veri kapsamını denetlemeyi zorlaştırır.

## Karar

Tenant, dataset, sürüm, kolon ve satır kimlikli `core.dataset_search`, tanımlı metin kolonlarının ilk 256 karakterini PostgreSQL `lower` ile saklar. Mevcut sürümler göçte işlenir. Yükleme aynı işlemde yeni sürümün dizinini kurar ve etkin sürüm işaretçisini taşır. Arama önce dizinden sonuç anahtarlarını sınırlar ve ardından yalnız bu satırları okur.

Arama etkin ve arşivlenmemiş sürümde, etikette büyük küçük harften bağımsız düz metin öneki kullanır. En fazla 100 karakterlik `q` için desen karakterleri metin olarak işlenir. Sadece 1.000 seçenek döner ve filtre hesabı server tarafında kalır.

Respondent ucu `POST` gövdesinde yayımlanmış alan yolunu ve filtre için aday yanıtları alır. Tenant, kaynak ve kolon kimlikleri oturum ve yayımdan çözülür. Yalnız görünür ve etkin bir yayın alanı seçenek isteyebilir. Değer kolonu metin, tarih veya sayı, etiket kolonu metin olmalıdır. Halen filtreye uyan seçimler önceliklidir. Yanıt yalnız değer ve etiket çiftlerini taşır ve 256 KiB ile sınırlıdır.

Gönderim yalnız seçilen değerleri ve aynı satır filtresini çözer. Değer veya etiket boşsa satır seçenek olarak kullanılmaz. Gönderim iki aşamada kaynağın sürüm, arşiv ve revizyon kimliğini karşılaştırır. Yazım tamamlanana kadar güncel metadata paylaşımlı kilitle korunur.

Runtime seçenek denetimine sorgu geri çağrısını bağlar. Yanıt değişiklikleri veya yeni sorgu önceki isteği iptal eder. Kaynak araması `state.options` üzerinden aynı renderer denetimini kullanır.

## Sonuçlar

Metin dizini yükleme sırasında ek depolama ve yazım kullanır. Tarihsel sürümler ve dizinleri korunur. Arama etiket önekiyle çalışır. `filter` ve gönderim denetimi engine’in aynı ifadelerini kullanır.
