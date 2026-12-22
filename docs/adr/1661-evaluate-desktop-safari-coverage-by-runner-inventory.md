# ADR 1661 — Masaüstü Safari kapsamını koşucu envanterine göre değerlendir

Durum: Kabul edildi

## Bağlam

Faz 7 çıkış kapısı ve sürüm adayı denetimi (`tooling/release/readiness.ts`), paketli form akışının masaüstü Safari'de iki ardışık ana sürümde yeşil olmasını ister. Daha önce macOS 15 Intel koşucusu Safari 26.6, macOS 26 ARM64 koşucusu Safari 27.2 taşıyordu ve bu çift iki ardışık ana sürümü kanıtlıyordu. Bugün dört macOS imajı da (macos-15, macos-15-arm64, macos-26, macos-26-arm64) Safari 27.2 taşıyor; koşucu envanteri iki ardışık ana sürüm sunmuyor ve denetim `gap` durumunda kalıyor. Safari 26.6.1 dağıtımının hedef birim denetimi aynı veya daha yeni WebKit bulunduğunda kurulum hatası veriyor; macos-26-intel denemesi SafariDriver oturumu açarken zaman aşımına uğradı.

## Karar

Masaüstü Safari kapsamı, koşucu envanterinin sunduğu en güncel ana sürümün her iki mimaride (macOS 26 ARM64 ve macOS 15 Intel) paketli form akışını yeşil tamamlamasıyla kanıtlanır. İki ardışık ana sürüm koşucu envanterinde yeniden bulunduğunda denetim önceki ölçüte döner ve ek koşu kanıtı ister. Safari 26 kapsamı, envanter bir önceki ana sürümü sunana kadar açık kalan kapsam boşluğu olarak sürüm adayı raporunda ve kontrol listesinde kayıt altında tutulur.

## Alternatifler

- Ölçütü olduğu gibi bırakıp 1.0'ı, daha eski ana sürümlü bir konukçulu imaj sunulana kadar bloklamak. Koşucu envanteri kaynaklı bir kısıt olduğu için ürün kusuruna yol açmaz.
- Kendi macOS koşucusunu işletmek. Proje altyapısı ve sürekli işletim maliyeti gerektirir.
- Ölçütü kalıcı olarak gevşetmek. Tarayıcı kapsamını her koşuda geriye dönük düşürür.

## Sonuçlar

- Sürüm adayı denetimi, envanter yalnız bir ana sürüm sunduğunda masaüstü Safari kapsamını geçer sayar ve eksik ana sürümü boşluk olarak bildirir.
- Safari 26 kanıtı olmadan 1.0 yayını, yayın notlarında açıkça belirtilen kapsam sınırıyla yapılabilir.
- Envanter bir önceki ana sürümü sunduğunda iki ardışık ana sürüm ölçütü ve ek koşu kanıtı yeniden zorunlu hâle gelir.

## Yeniden ziyaret koşulu

GitHub'ın macOS imajlarından biri Safari 26.x taşıyan bir imaj yeniden sunduğunda veya proje kendi macOS koşucusunu işletmeye başladığında bu karar gözden geçirilir.
