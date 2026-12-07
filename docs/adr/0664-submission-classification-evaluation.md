# ADR 0664 — Yanıt sınıflandırmasını iki dilde ölç

Durum: Kabul edildi

## Bağlam

Sınıflandırma eşiği 200 metinde ölçülür. Kayıtlı sonuçlar ürün akışını doğrular. Gerçek model kalitesi bağımsızdır.

## Karar

Beş destek kategorisi için 50 sentetik bildirim Türkçe ve İngilizce hazırlanır. Her dilde doğrudan ve aktarılan anlatım ayrı vaka olur. Beklenen kategori veri setindedir. Üretim çözümleyicisi tek yapılandırılmış sonuç döndürür ve yerel referans koşusu paketli gizlilik koruyucusunu kullanır.

## Sonuçlar

JSON ve Markdown model kimliğini, istem sürümünü ve doğru kategori oranını bildirir. Hatalar toplamda başarısız sayılır. Raporlara yanıt metni veya modelden gelen serbest metin eklenmez.
