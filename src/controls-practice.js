import { Driver, tick } from './controls.js'
import { Drive, Road } from './drive.js'

// A flat, open test area keeps shift guards, steering and pedal filters on
// the game clock without creating a timed stage or storing any telemetry.
export function practice(settings) {
  const length = 100000
  const road = new Road(
    {
      length,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: -length },
      ],
    },
    'asphalt',
    settings.handlingV2,
  )
  road.width = length / 2
  const car = new Drive(road, settings.livery)
  const driver = new Driver(settings)
  car.reset(length / 2)
  let rejectedUntil = 0
  return {
    car,
    driver,
    advance(now, seconds) {
      driver.advance(now, seconds, (input, boundary) => {
        const reverse = car.reverse
        car.step(input, tick, settings)
        if (car.shiftRejected || (input.reverse && car.reverse === reverse)) rejectedUntil = boundary + 480
        else if (input.shift || input.reverse) rejectedUntil = 0
      })
      return now < rejectedUntil
    },
  }
}
